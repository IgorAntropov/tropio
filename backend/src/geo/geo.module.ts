import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { GeoAccess } from './geo-access.js';
import { GeoDatabase } from './geo-database.js';
import { GEO_OPTIONS } from './geo.config.js';
import type { GeoOptions } from './geo.config.js';
import { GeoController } from './geo.controller.js';
import { PhotonPlaceSearch } from './place-search/photon-place-search.js';
import { PlaceSearchService } from './place-search/place-search.service.js';
import { PlaceExpertGeo } from './pois/place-expert-geo.js';
import { PoiAccess } from './pois/poi-access.js';
import { PoiAuthorWithdrawals } from './pois/poi-author-withdrawals.js';
import { PoiDuplicatesController } from './pois/poi-duplicates.controller.js';
import { PoiDuplicatesService } from './pois/poi-duplicates.service.js';
import { PoiFavoriteGeo } from './pois/poi-favorite-geo.js';
import { PoiGuideGeo } from './pois/poi-guide-geo.js';
import { PoiPublicationMediaController } from './pois/poi-publication-media.controller.js';
import { PoiPublicationMediaService } from './pois/poi-publication-media.service.js';
import { PoiPublicationsController } from './pois/poi-publications.controller.js';
import { PoiPublicationsService } from './pois/poi-publications.service.js';
import { PoiReplacementService } from './pois/poi-replacement.service.js';
import { PoiReportRetention } from './pois/poi-report-retention.js';
import { PoiReportsController } from './pois/poi-reports.controller.js';
import { PoiReportsService } from './pois/poi-reports.service.js';
import { PoiTripActivity } from './pois/poi-trip-activity.js';
import { PoiTripUseEvidence } from './pois/poi-trip-use-evidence.js';
import { PoiService } from './pois/poi.service.js';
import { GeoPublicationService } from './publication/geo-publication.service.js';
import { GeoProviders } from './providers/index.js';
import { AiRouteImports } from './routes/ai-route-imports.js';
import { RouteDayCopies } from './routes/route-day-copies.js';
import { RouteService } from './routes/route.service.js';
import { TripRouteCopies } from './routes/trip-route-copies.js';

@Module({})
export class GeoModule {
  static configure(options: GeoOptions, identity: DynamicModule, travel: DynamicModule): DynamicModule {
    return {
      module: GeoModule,
      imports: [identity, travel],
      controllers: [GeoController, PoiDuplicatesController, PoiPublicationsController, PoiPublicationMediaController, PoiReportsController],
      providers: [
        { provide: GEO_OPTIONS, useValue: options },
        { provide: GeoProviders, useFactory: () => new GeoProviders(options.providers) },
        {
          provide: PhotonPlaceSearch,
          useFactory: () => new PhotonPlaceSearch(
            options.providers?.placeSearchPhotonUrl ?? process.env.TROPIO_PLACE_SEARCH_PHOTON_URL,
            options.providers?.fetcher,
          ),
        },
        GeoDatabase,
        GeoPublicationService,
        GeoAccess,
        PlaceSearchService,
        RouteDayCopies,
        RouteService,
        TripRouteCopies,
        AiRouteImports,
        PlaceExpertGeo,
        PoiAccess,
        PoiAuthorWithdrawals,
        PoiDuplicatesService,
        PoiFavoriteGeo,
        PoiGuideGeo,
        PoiPublicationsService,
        PoiPublicationMediaService,
        PoiReplacementService,
        PoiReportRetention,
        PoiReportsService,
        PoiTripActivity,
        PoiTripUseEvidence,
        PoiService,
      ],
      exports: [AiRouteImports, GeoPublicationService, GeoProviders, PlaceExpertGeo, PoiAuthorWithdrawals, PoiFavoriteGeo, PoiGuideGeo, PoiService, PoiTripActivity, PoiTripUseEvidence, RouteDayCopies, TripRouteCopies],
    };
  }
}
