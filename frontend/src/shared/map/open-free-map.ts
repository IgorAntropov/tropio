import type {
  StyleSpecification,
  SymbolLayerSpecification,
} from 'maplibre-gl';

const origin = 'https://tiles.openfreemap.org';
export const openFreeMapStyleUrl = `${origin}/styles/liberty`;
export const openFreeMapBasemaps = {
  liberty: openFreeMapStyleUrl,
  positron: `${origin}/styles/positron`,
} as const;
export type OpenFreeMapBasemap = keyof typeof openFreeMapBasemaps;
export const openFreeMapSource = 'openmaptiles';

const resourcePaths = [
  /^\/styles\/(?:liberty|positron)$/,
  /^\/(?:planet|backup_planet)$/,
  /^\/(?:planet|backup_planet)\/\d{8}_\d{6}_pt\/\d+\/\d+\/\d+\.pbf$/,
  /^\/natural_earth\/ne2sr\/\d+\/\d+\/\d+\.png$/,
  /^\/fonts\/(?:[\w.,-]|%20|%2[cC])+\/\d+-\d+\.pbf$/,
  /^\/sprites\/ofm_[a-f\d]+\/ofm(?:@2x)?\.(?:json|png)$/,
];

export function openFreeMapResource(path: string): string | undefined {
  try {
    const url = new URL(path);
    if (url.protocol === 'https:' && url.origin === origin && !url.username && !url.password && !url.search && !url.hash
      && resourcePaths.some(pattern => pattern.test(url.pathname))) {
      return url.href;
    }
  }
  catch {
    return undefined;
  }
}

const roadNumberLayer: SymbolLayerSpecification = {
  'id': 'highway-shield-non-us',
  'type': 'symbol',
  'source': openFreeMapSource,
  'source-layer': 'transportation_name',
  'minzoom': 10,
  'filter': ['all', ['has', 'ref'], ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary'], true, false]],
  'layout': {
    'symbol-placement': 'line',
    'symbol-spacing': 440,
    'text-field': ['get', 'ref'],
    'text-font': ['Noto Sans Regular'],
    'text-size': 12,
    'text-padding': 4,
  },
  'paint': {
    'text-color': '#384a43',
    'text-halo-color': '#ffffff',
    'text-halo-width': 2,
  },
};

const addressLayer: SymbolLayerSpecification = {
  'id': 'tropio-address-number',
  'type': 'symbol',
  'source': openFreeMapSource,
  'source-layer': 'housenumber',
  'minzoom': 17.5,
  'layout': {
    'text-field': ['get', 'housenumber'],
    'text-font': ['Noto Sans Regular'],
    'text-size': 12,
    'text-padding': 2,
  },
  'paint': {
    'text-color': '#354440',
    'text-halo-color': '#ffffff',
    'text-halo-width': 1,
  },
};

export function prepareOpenFreeMapStyle(_previous: StyleSpecification | undefined, style: StyleSpecification): StyleSpecification {
  const layers = style.layers.map((layer) => {
    if (layer.id === roadNumberLayer.id) {
      return roadNumberLayer;
    }
    if (layer.type !== 'symbol' || (!layer.id.startsWith('highway-name-') && layer['source-layer'] !== 'place' && layer['source-layer'] !== 'water_name')) {
      return layer;
    }
    return {
      ...layer,
      layout: {
        ...layer.layout,
        'text-field': ['coalesce', ['get', 'name:ru'], ['get', 'name'], ['get', 'name_en']],
      },
    } satisfies SymbolLayerSpecification;
  });
  return { ...style, layers: [...layers, addressLayer] };
}

export function prepareOpenFreeMapBasemapLayers(current: StyleSpecification, next: StyleSpecification): StyleSpecification['layers'] | undefined {
  const activeSource = current.sources[openFreeMapSource];
  const nextSource = next?.sources?.[openFreeMapSource];
  if (next?.version !== 8 || activeSource?.type !== 'vector' || nextSource?.type !== 'vector'
    || !nextSource.url || nextSource.url !== activeSource.url
    || !Object.keys(next.sources).every(source => Object.hasOwn(current.sources, source))
    || !Array.isArray(next.layers) || !next.layers.some(layer => layer?.type === 'background')
    || !next.layers.some(layer => layer?.type === 'fill' && layer.source === openFreeMapSource)) {
    return undefined;
  }
  return prepareOpenFreeMapStyle(undefined, next).layers;
}
