import process from 'node:process';
import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { GeoProviders } from '../geo/providers/index.js';
import { AiRouteImports } from '../geo/routes/ai-route-imports.js';
import { AiDraftImports } from '../travel/ai-draft-imports.js';
import { AiPreviewConfirmation } from './ai-preview-confirmation.js';
import { AiPreviewController } from './ai-preview.controller.js';
import { AiPreviewPlanner } from './ai-preview-planner.js';
import { AiPreviewVersions } from './ai-preview-versions.js';
import { aiValhalla } from './ai-valhalla.js';
import type { AiPreviewProviders } from './preview-providers.js';
import { ConfiguredAiPreviewProviders } from './preview-providers.js';

interface AiPreviewOptions {
  providers: AiPreviewProviders;
  signingKey: Buffer;
  routing?: Pick<GeoProviders, 'preview' | 'routingGraph'>;
  routeIntervalMs?: number;
}

@Module({})
export class AiPreviewModule {
  static configured(identity: DynamicModule, geo: DynamicModule, travel: DynamicModule): DynamicModule[] {
    if (process.env.TROPIO_AI_PREVIEW_ENABLED !== '1') {
      return [];
    }
    const photonUrl = process.env.TROPIO_AI_PHOTON_URL;
    const groqApiKey = process.env.GROQ_API_KEY;
    const externalValhallaUrl = process.env.TROPIO_AI_VALHALLA_URL?.trim();
    const defaultRouting = process.env.TROPIO_VALHALLA_URL && process.env.TROPIO_VALHALLA_GRAPH_VERSION;
    const signingKey = process.env.TROPIO_AI_PREVIEW_SIGNING_KEY ?? '';
    if (!photonUrl || !groqApiKey || (!externalValhallaUrl && !defaultRouting)) {
      throw new Error('AI preview requires Photon, Groq and Valhalla configuration');
    }
    if (!/^[A-Za-z0-9_-]{43}$/u.test(signingKey)) {
      throw new Error('AI preview requires TROPIO_AI_PREVIEW_SIGNING_KEY');
    }
    return [AiPreviewModule.configure(identity, geo, travel, {
      providers: new ConfiguredAiPreviewProviders({ photonUrl, groqApiKey }),
      signingKey: Buffer.from(signingKey, 'base64url'),
      routing: externalValhallaUrl ? aiValhalla(externalValhallaUrl) : undefined,
      routeIntervalMs: externalValhallaUrl ? 0 : undefined,
    })];
  }

  static configure(identity: DynamicModule, geo: DynamicModule, travel: DynamicModule, options: AiPreviewOptions): DynamicModule {
    return {
      module: AiPreviewModule,
      imports: [identity, geo, travel],
      controllers: [AiPreviewController],
      providers: [
        {
          provide: AiPreviewPlanner,
          inject: [GeoProviders],
          useFactory: (providers: GeoProviders) => new AiPreviewPlanner(options.providers, options.routing ?? providers, options.routeIntervalMs),
        },
        { provide: AiPreviewVersions, useValue: new AiPreviewVersions(options.signingKey) },
        {
          provide: AiPreviewConfirmation,
          inject: [AiPreviewVersions, AiDraftImports, AiRouteImports, GeoProviders],
          useFactory: (versions: AiPreviewVersions, drafts: AiDraftImports, routes: AiRouteImports, providers: GeoProviders) =>
            new AiPreviewConfirmation(versions, drafts, routes, options.routing ?? providers, options.routeIntervalMs),
        },
      ],
    };
  }
}
