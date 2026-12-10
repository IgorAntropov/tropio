import type {
  ErrorEvent,
  HillshadeLayerSpecification,
  Map,
  MapSourceDataEvent,
  StyleSpecification,
} from 'maplibre-gl';
import {
  isTerrainPilotTile,
  terrainPilotPath,
} from '../../../shared/utils/terrain-pilot-files';
import type { MapBounds } from './types';
import { mapBoundsContain } from './viewport';

const sourceId = 'tropio-terrain-tomsk';
const terrainPitch = 45;
const hillshade: HillshadeLayerSpecification = {
  id: 'tropio-terrain-tomsk-shade',
  type: 'hillshade',
  source: sourceId,
  paint: {
    'hillshade-exaggeration': 0.32,
    'hillshade-illumination-anchor': 'map',
    'hillshade-shadow-color': '#354b50',
  },
};
const terrainBounds: MapBounds = [84.9, 56.42, 84.98, 56.49];
const tileBounds: MapBounds = [84.814453125, 56.38958352561304, 84.990234375, 56.53525774684847];

export type TerrainPilotState = 'outside' | 'available' | 'loading' | 'active' | 'failed';

export class TerrainPilot {
  private readonly assetBase: string;
  private state: TerrainPilotState = 'outside';
  private timeout?: number;
  private hasTile = false;

  constructor(
    private readonly map: Map,
    baseURL: string,
    private readonly onState: (state: TerrainPilotState) => void,
  ) {
    this.assetBase = new URL(terrainPilotPath.slice(1), new URL(baseURL, window.location.origin)).href;
    this.map.on('moveend', this.updateCoverage);
    this.map.on('resize', this.updateCoverage);
    this.map.on('sourcedataloading', this.onTileLoading);
    this.map.on('sourcedata', this.onTileData);
    this.map.on('error', this.onTileError);
    this.updateCoverage();
  }

  get enabled(): boolean {
    return this.state === 'loading' || this.state === 'active';
  }

  resource(url: string): string | undefined {
    if (url.startsWith(this.assetBase) && isTerrainPilotTile(url.slice(this.assetBase.length))) {
      return url;
    }
  }

  basemapLayers(layers: StyleSpecification['layers']): StyleSpecification['layers'] {
    if (!this.enabled) {
      return layers;
    }
    const before = layers.findIndex(layer => layer.type === 'symbol');
    const index = before < 0 ? layers.length : before;
    return [...layers.slice(0, index), hillshade, ...layers.slice(index)];
  }

  toggle(firstOverlay: string): void {
    if (this.enabled) {
      this.disable();
      return;
    }
    if (!this.inCoverage()) {
      this.setState('outside');
      return;
    }

    this.map.stop();
    const camera = this.camera();
    this.hasTile = false;
    this.setState('loading');
    this.startDeadline();
    try {
      const notice = this.assetBase + 'NOTICE.txt';
      this.map.addSource(sourceId, {
        type: 'raster-dem',
        tiles: [`${this.assetBase}{z}/{x}/{y}.png`],
        bounds: [...tileBounds],
        minzoom: 12,
        maxzoom: 13,
        tileSize: 256,
        encoding: 'terrarium',
        attribution: `<a href="${notice}">Copernicus DEM GLO-30</a>`,
      });
      this.map.setTerrain({ source: sourceId, exaggeration: 1 });
      const before = this.map.getStyle().layers.find(layer => layer.type === 'symbol' || layer.id === firstOverlay);
      this.map.addLayer(hillshade, before?.id);
      this.map.setMaxPitch(terrainPitch);
      this.map.jumpTo({ ...camera, pitch: terrainPitch });
      if (this.enabled) {
        this.map.setMinPitch(terrainPitch);
      }
    }
    catch {
      this.flatten('failed');
    }
  }

  disable(): void {
    if (this.enabled) {
      this.flatten(this.inCoverage() ? 'available' : 'outside');
    }
  }

  destroy(): void {
    this.clearDeadline();
    this.map.off('moveend', this.updateCoverage);
    this.map.off('resize', this.updateCoverage);
    this.map.off('sourcedataloading', this.onTileLoading);
    this.map.off('sourcedata', this.onTileData);
    this.map.off('error', this.onTileError);
  }

  private camera() {
    return { center: this.map.getCenter(), zoom: this.map.getZoom(), bearing: this.map.getBearing() };
  }

  private inCoverage(): boolean {
    const view = this.map.getBounds();
    return this.map.getZoom() >= 12 && mapBoundsContain(terrainBounds, [
      view.getWest(), view.getSouth(), view.getEast(), view.getNorth(),
    ]);
  }

  private setState(state: TerrainPilotState): void {
    if (state !== this.state) {
      this.state = state;
      this.onState(state);
    }
  }

  private flatten(state: 'outside' | 'available' | 'failed'): void {
    const camera = this.camera();
    this.clearDeadline();
    this.setState(state);
    if (this.map.getTerrain()?.source === sourceId) {
      this.map.setTerrain(null);
    }
    if (this.map.getLayer(hillshade.id)) {
      this.map.removeLayer(hillshade.id);
    }
    if (this.map.getSource(sourceId)) {
      this.map.removeSource(sourceId);
    }
    this.map.setMinPitch(0);
    this.map.jumpTo({ ...camera, pitch: 0 });
    this.map.setMaxPitch(0);
  }

  private updateCoverage = (): void => {
    if (!this.inCoverage()) {
      if (this.enabled) {
        this.flatten('outside');
      }
      else {
        this.setState('outside');
      }
    }
    else if (this.state === 'outside') {
      this.setState('available');
    }
  };

  private startDeadline(): void {
    this.timeout ??= window.setTimeout(() => this.flatten('failed'), 8000);
  }

  private clearDeadline(): void {
    window.clearTimeout(this.timeout);
    this.timeout = undefined;
  }

  private onTileLoading = (event: MapSourceDataEvent): void => {
    if (this.enabled && event.sourceId === sourceId) {
      this.startDeadline();
    }
  };

  private onTileData = (event: MapSourceDataEvent): void => {
    if (this.enabled && event.sourceId === sourceId) {
      this.hasTile ||= Boolean(event.tile);
      if (this.hasTile && event.isSourceLoaded) {
        this.clearDeadline();
        this.setState('active');
      }
    }
  };

  private onTileError = (event: ErrorEvent & { sourceId?: string }): void => {
    if (this.enabled && event.sourceId === sourceId) {
      this.flatten('failed');
    }
  };
}
