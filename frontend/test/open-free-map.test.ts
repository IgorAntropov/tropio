import type { StyleSpecification } from 'maplibre-gl';
import {
  expect,
  it,
} from 'vitest';
import {
  openFreeMapResource,
  openFreeMapStyleUrl,
  prepareOpenFreeMapStyle,
} from '../src/shared/map/open-free-map';

it('allows only the HTTPS resources used by the Liberty basemap', () => {
  const origin = 'https://tiles.openfreemap.org';
  const allowed = [
    openFreeMapStyleUrl,
    `${origin}/planet`,
    `${origin}/planet/20261122_124456_pt/14/11790/5073.pbf`,
    `${origin}/backup_planet`,
    `${origin}/backup_planet/20261122_124456_pt/14/11790/5073.pbf`,
    `${origin}/natural_earth/ne2sr/3/5/2.png`,
    `${origin}/fonts/Noto%20Sans%20Regular/1024-1279.pbf`,
    `${origin}/sprites/ofm_f384/ofm.json`,
    `${origin}/sprites/ofm_f384/ofm@2x.png`,
  ];
  expect(allowed.map(openFreeMapResource)).toEqual(allowed);
  const blocked = [
    'not a URL',
    'http://tiles.openfreemap.org/planet',
    'https://tiles.openfreemap.org.evil.example/planet',
    'https://tiles.openfreemap.org:8443/planet',
    'https://user:pass@tiles.openfreemap.org/planet',
    `${origin}/styles/positron`,
    `${origin}/planet/anything`,
    `${origin}/planet?redirect=https://elsewhere.example`,
    `${origin}/backup_planet/anything`,
    `${origin}/backup_planet?redirect=https://elsewhere.example`,
    `${origin}/fonts/Noto%2fSans/0-255.pbf`,
    `${origin}/sprites/ofm_f384/anything.png`,
  ];
  expect(blocked.map(openFreeMapResource)).toEqual(blocked.map(() => undefined));
});

it('keeps Liberty sources and layer order while localizing labels and adding street detail', () => {
  const style: StyleSpecification = {
    version: 8,
    sources: { openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
    layers: [
      { id: 'background', type: 'background' },
      {
        'id': 'highway-shield-non-us',
        'type': 'symbol',
        'source': 'openmaptiles',
        'source-layer': 'transportation_name',
      },
      {
        'id': 'highway-name-minor',
        'type': 'symbol',
        'source': 'openmaptiles',
        'source-layer': 'transportation_name',
      },
      {
        'id': 'place-city',
        'type': 'symbol',
        'source': 'openmaptiles',
        'source-layer': 'place',
      },
      {
        'id': 'water-name',
        'type': 'symbol',
        'source': 'openmaptiles',
        'source-layer': 'water_name',
      },
    ],
  };
  const result = prepareOpenFreeMapStyle(undefined, style);
  const names = ['coalesce', ['get', 'name:ru'], ['get', 'name'], ['get', 'name_en']];

  expect(result.sources).toBe(style.sources);
  expect(result.layers).toMatchObject([
    style.layers[0],
    {
      'id': 'highway-shield-non-us',
      'minzoom': 10,
      'source-layer': 'transportation_name',
      'layout': { 'text-field': ['get', 'ref'] },
    },
    { id: 'highway-name-minor', layout: { 'text-field': names } },
    { id: 'place-city', layout: { 'text-field': names } },
    { id: 'water-name', layout: { 'text-field': names } },
    { 'minzoom': 17.5, 'source-layer': 'housenumber', 'layout': { 'text-field': ['get', 'housenumber'] } },
  ]);
});
