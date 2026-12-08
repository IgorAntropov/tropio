import process from 'node:process';
import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { PoiService } from '../geo/pois/poi.service.js';
import {
  externalValhalla,
  externalValhallaUrl,
} from '../geo/providers/external-valhalla.js';
import { GeoProviders } from '../geo/providers/index.js';
import { AiRouteImports } from '../geo/routes/ai-route-imports.js';
import { AiDraftImports } from '../travel/ai-draft-imports.js';
import { AiDialogIntent } from './ai-dialog-intent.js';
import { AiDialogController } from './ai-dialog.controller.js';
import { AiPlaceDetails } from './ai-place-details.js';
import { AiPreviewConfirmation } from './ai-preview-confirmation.js';
import { AiPreviewController } from './ai-preview.controller.js';
import { AiPreviewPlanner } from './ai-preview-planner.js';
import { AiPreviewVersions } from './ai-preview-versions.js';
import { AiRoadTripDialog } from './ai-road-trip-dialog.js';
import { AiRoadTripPlanner } from './ai-road-trip-planner.js';
import { PlaceOpenData } from './place-open-data.js';
import type { AiPreviewProviders } from './preview-providers.js';
import { ConfiguredAiPreviewProviders } from './preview-providers.js';
import { RoadTripCrossingDialog } from './road-trip-crossing-dialog.js';
import { createCrossingSourceReader } from './road-trip-crossing-sources.js';
import {
  readRoadTripAccommodationPrice,
  readRoadTripFoodPrice,
  readRoadTripFuelPrice,
} from './road-trip-fuel-prices.js';
import { createRoadTripVisitPriceReader } from './road-trip-visit-prices.js';
import type { VehicleFerryProvider } from './road-trip-vehicle-ferry.js';

interface AiPreviewOptions {
  providers: AiPreviewProviders;
  signingKey: Buffer;
  routing?: Pick<GeoProviders, 'preview' | 'routingGraph'> & Partial<Pick<GeoProviders, 'locateRoadPoint'>>;
  routeIntervalMs?: number;
  overturePath?: string;
  placeDetails?: Pick<AiPlaceDetails, 'read'>;
  visitPrices?: ReturnType<typeof createRoadTripVisitPriceReader>;
  crossing?: RoadTripCrossingDialog;
  vehicleFerry?: VehicleFerryProvider;
}

@Module({})
export class AiPreviewModule {
  static configured(identity: DynamicModule, geo: DynamicModule, travel: DynamicModule): DynamicModule[] {
    if (process.env.TROPIO_AI_PREVIEW_ENABLED !== '1') {
      return [];
    }
    const photonUrl = process.env.TROPIO_AI_PHOTON_URL;
    const provider = process.env.TROPIO_AI_PROVIDER || 'groq';
    if (provider !== 'groq' && provider !== 'zai') {
      throw new Error('Invalid TROPIO_AI_PROVIDER');
    }
    const keyName = provider === 'zai' ? 'ZAI_API_KEY' : 'GROQ_API_KEY';
    const apiKey = process.env[keyName];
    if (!apiKey?.trim()) {
      throw new Error('AI preview requires ' + keyName);
    }
    const sharedLiveUrl = process.env.TROPIO_VALHALLA_LIVE_URL?.trim();
    const aiRoutingUrl = process.env.TROPIO_AI_VALHALLA_URL?.trim();
    const defaultRouting = sharedLiveUrl || (process.env.TROPIO_VALHALLA_URL && process.env.TROPIO_VALHALLA_GRAPH_VERSION);
    const signingKey = process.env.TROPIO_AI_PREVIEW_SIGNING_KEY ?? '';
    if (!photonUrl || (!aiRoutingUrl && !defaultRouting)) {
      throw new Error('AI preview requires Photon and Valhalla configuration');
    }
    if (!/^[A-Za-z0-9_-]{43}$/u.test(signingKey)) {
      throw new Error('AI preview requires TROPIO_AI_PREVIEW_SIGNING_KEY');
    }
    const sameEndpoint = aiRoutingUrl && sharedLiveUrl && externalValhallaUrl(aiRoutingUrl) === externalValhallaUrl(sharedLiveUrl);
    return [AiPreviewModule.configure(identity, geo, travel, {
      providers: new ConfiguredAiPreviewProviders({
        photonUrl,
        ...(provider === 'zai' ? { zaiApiKey: apiKey } : { groqApiKey: apiKey }),
      }),
      signingKey: Buffer.from(signingKey, 'base64url'),
      routing: aiRoutingUrl && !sameEndpoint ? externalValhalla(aiRoutingUrl) : undefined,
      routeIntervalMs: aiRoutingUrl || sharedLiveUrl ? 0 : undefined,
      overturePath: process.env.TROPIO_AI_OVERTURE_PATH?.trim(),
      visitPrices: createRoadTripVisitPriceReader(new PlaceOpenData(fetch)),
      crossing: new RoadTripCrossingDialog(createCrossingSourceReader()),
    })];
  }

  static configure(identity: DynamicModule, geo: DynamicModule, travel: DynamicModule, options: AiPreviewOptions): DynamicModule {
    return {
      module: AiPreviewModule,
      imports: [identity, geo, travel],
      controllers: [AiPreviewController, AiDialogController],
      providers: [
        {
          provide: AiPreviewPlanner,
          inject: [GeoProviders],
          useFactory: (providers: GeoProviders) => new AiPreviewPlanner(options.providers, options.routing ?? providers, options.routeIntervalMs),
        },
        {
          provide: AiRoadTripPlanner,
          inject: [GeoProviders],
          useFactory: (providers: GeoProviders) => new AiRoadTripPlanner(options.providers, options.routing ?? providers, options.routeIntervalMs,
            readRoadTripFuelPrice, readRoadTripAccommodationPrice, readRoadTripFoodPrice, options.visitPrices, options.vehicleFerry),
        },
        { provide: AiPreviewVersions, useValue: new AiPreviewVersions(options.signingKey) },
        { provide: AiDialogIntent, inject: [AiPreviewVersions], useFactory: (versions: AiPreviewVersions) => new AiDialogIntent(versions) },
        {
          provide: AiRoadTripDialog,
          inject: [AiPreviewVersions],
          useFactory: (versions: AiPreviewVersions) => new AiRoadTripDialog(options.signingKey,
            options.providers.resolveRoadTripOrigin?.bind(options.providers), versions, options.crossing, options.vehicleFerry),
        },
        {
          provide: AiPlaceDetails,
          inject: [{ token: PoiService, optional: true }],
          useFactory: (pois?: PoiService) => options.placeDetails ?? new AiPlaceDetails(pois, { overturePath: options.overturePath }),
        },
        {
          provide: AiPreviewConfirmation,
          inject: [AiPreviewVersions, AiDraftImports, AiRouteImports, GeoProviders],
          useFactory: (versions: AiPreviewVersions, drafts: AiDraftImports, routes: AiRouteImports, providers: GeoProviders) =>
            new AiPreviewConfirmation(versions, drafts, routes, options.routing ?? providers, options.routeIntervalMs, options.vehicleFerry),
        },
      ],
    };
  }
}
