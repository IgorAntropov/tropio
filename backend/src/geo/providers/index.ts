import { BffProblem } from '../../http/bff-problem.js';
import { CopernicusDem } from './copernicus-dem.js';
import { externalValhalla } from './external-valhalla.js';
import { Valhalla } from './valhalla.js';
import type {
  GeoLine,
  LonLat,
} from './geometry.js';
import type {
  Preview,
  PreviewRequest,
  ValhallaOptions,
} from './valhalla.js';

export type {
  GeoLine,
  LonLat,
  TransportMode,
} from './geometry.js';
export type { Elevation } from './copernicus-dem.js';
export type {
  Preview,
  PreviewRequest,
} from './valhalla.js';

export type GeoProvidersOptions = ValhallaOptions & { demManifestPath?: string; placeSearchPhotonUrl?: string };

export class GeoProviders {
  private readonly valhalla: Valhalla;
  private readonly dem: CopernicusDem;
  private readonly liveGraph: boolean;

  constructor(options: GeoProvidersOptions = {}) {
    const liveUrl = options.valhallaUrl ? undefined : process.env.TROPIO_VALHALLA_LIVE_URL?.trim();
    this.valhalla = liveUrl ? externalValhalla(liveUrl, options.fetcher) : new Valhalla(options);
    this.liveGraph = Boolean(liveUrl || options.liveGraph);
    this.dem = new CopernicusDem(options.demManifestPath ?? process.env.TROPIO_DEM_MANIFEST);
  }

  preview(request: PreviewRequest): Promise<Preview> {
    return this.valhalla.preview(request);
  }

  routingGraph(signal: AbortSignal): Promise<string> {
    return this.valhalla.routingGraph(signal);
  }

  locateRoadPoint(point: LonLat, signal: AbortSignal): Promise<LonLat | undefined> {
    return this.valhalla.locateRoadPoint(point, signal);
  }

  async withStableGraph<T>(build: (router: Pick<GeoProviders, 'preview' | 'elevation'>) => Promise<T>): Promise<T> {
    if (!this.liveGraph) {
      return build(this);
    }
    let graph: Promise<string> | undefined;
    const result = await build({
      preview: async (request) => {
        if (request.build_mode === 'straight') {
          return this.preview(request);
        }
        graph ??= this.valhalla.routingGraph(request.signal);
        return this.preview({ ...request, graphVersion: await graph });
      },
      elevation: line => this.elevation(line),
    });
    if (graph && await this.valhalla.routingGraph() !== await graph) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    return result;
  }

  elevation(line: GeoLine, signal?: AbortSignal) {
    return this.dem.elevation(line, signal);
  }
}
