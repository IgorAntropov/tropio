import process from 'node:process';
import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { GeoProviders } from '../geo/providers/index.js';
import { AiPreviewController } from './ai-preview.controller.js';
import { AiPreviewPlanner } from './ai-preview-planner.js';
import type { AiPreviewProviders } from './preview-providers.js';
import { ConfiguredAiPreviewProviders } from './preview-providers.js';

interface AiPreviewOptions {
  providers: AiPreviewProviders;
  routeIntervalMs?: number;
}

@Module({})
export class AiPreviewModule {
  static configured(identity: DynamicModule, geo: DynamicModule): DynamicModule[] {
    if (process.env.TROPIO_AI_PREVIEW_ENABLED !== '1') {
      return [];
    }
    const photonUrl = process.env.TROPIO_AI_PHOTON_URL;
    const groqApiKey = process.env.GROQ_API_KEY;
    const valhallaUrl = process.env.TROPIO_VALHALLA_URL;
    const graphVersion = process.env.TROPIO_VALHALLA_GRAPH_VERSION;
    if (!photonUrl || !groqApiKey || !valhallaUrl || !graphVersion) {
      throw new Error('AI preview requires Photon, Groq and Valhalla configuration');
    }
    return [AiPreviewModule.configure(identity, geo, {
      providers: new ConfiguredAiPreviewProviders({ photonUrl, groqApiKey }),
    })];
  }

  static configure(identity: DynamicModule, geo: DynamicModule, options: AiPreviewOptions): DynamicModule {
    return {
      module: AiPreviewModule,
      imports: [identity, geo],
      controllers: [AiPreviewController],
      providers: [{
        provide: AiPreviewPlanner,
        inject: [GeoProviders],
        useFactory: (providers: GeoProviders) => new AiPreviewPlanner(options.providers, providers, options.routeIntervalMs),
      }],
    };
  }
}
