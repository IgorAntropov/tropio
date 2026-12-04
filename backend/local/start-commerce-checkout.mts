import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { URL } from 'node:url';
import fixture from '../../fixtures/demo/0044-organizations.json' with { type: 'json' };
import partnerFixture from '../../fixtures/demo/0045-partner-verification.json' with { type: 'json' };
import { Organizations } from '../dist/commerce/organizations.js';
import { PartnerVerifications } from '../dist/commerce/partner-verifications.js';
import { createApplication } from '../dist/create-application.js';
import { RouteService } from '../dist/geo/routes/route.service.js';
import {
  createOrganizationDepartureInput,
  createOrganizationTemplateInput,
} from '../dist/travel/organization-template-input.js';
import { OrganizationTravel } from '../dist/travel/organization-travel.js';
import { PublicationService } from '../dist/travel/publication.service.js';
import { TravelService } from '../dist/travel/travel.service.js';
import { updateTripInput } from '../dist/travel/travel-input.js';
import { allowLocalDemoData } from './demo-account.mts';

const browserOrigin = 'http://127.0.0.1:3543';
const bffPort = 3544;
const databases = ['IDENTITY', 'TRAVEL', 'GEO', 'SOCIAL', 'NOTIFICATION', 'MESSAGING', 'COMMERCE']
  .map(service => process.env[`TROPIO_${service}_DATABASE_URL`]);
if (process.env.NODE_ENV === 'production' || !databases.every((url): url is string => Boolean(url))
  || !allowLocalDemoData(databases, { browserOrigin, bffHost: '127.0.0.1', bffBaseUrl: `http://127.0.0.1:${bffPort}` })) {
  throw new Error('Checkout demo requires local service databases and a loopback browser');
}

async function prepareTrip(application: Awaited<ReturnType<typeof createApplication>>) {
  const org = fixture.organizations[0]!;
  const editor = { userId: org.ownerId, confirmSession: async () => {} };
  const organizations = application.get(Organizations);
  await organizations.create(editor, randomUUID(), { name: org.name, owner_user_id: org.ownerId }, org.id);
  await organizations.setMember(editor, org.id, org.editorId, true);
  const { organizationId, decisionId, verifierId, durationDays } = partnerFixture.partnerVerification;
  await application.get(PartnerVerifications).seedInitial(
    organizationId, decisionId, new Date(Date.now() + durationDays * 86_400_000).toISOString(), verifierId,
  );
  const organization = application.get(OrganizationTravel);
  const template = await organization.createTemplate(editor, org.id, randomUUID(), createOrganizationTemplateInput(org.template));
  const trip = await organization.createDeparture(editor, org.id, template.id, randomUUID(), createOrganizationDepartureInput({
    ...org.departure,
    template_revision_id: template.template_revision_id,
  }));
  if (trip.status === 'published') {
    return trip.id;
  }

  const photo = await readFile(new URL('../../frontend/public/landing/places/grove.webp', import.meta.url));
  const travel = application.get(TravelService);
  let draft = await travel.updateTrip(editor, trip.id, randomUUID(), updateTripInput({
    trip_revision_id: trip.trip_revision_id,
    visibility: 'public',
    timezone: 'Asia/Tomsk',
    difficulty: 'Легко',
    cover: { content_type: 'image/webp', data_base64: photo.toString('base64') },
  }));
  const day = draft.days[0]!;
  draft = await travel.bindRoute(editor, day.day_id, randomUUID(), { trip_revision_id: draft.trip_revision_id });
  const routeId = draft.days[0]!.route_id!;
  const geometry = await application.get(RouteService).replace(editor.userId, routeId, randomUUID(), {
    route_revision_id: null,
    points: [
      { name: 'Место сбора', position: { lon: 84.926, lat: 56.456 } },
      { name: 'Тропа в сосновом бору', position: { lon: 84.911, lat: 56.427 } },
      { name: 'Берег Томи', position: { lon: 84.896, lat: 56.413 } },
    ],
    tracks: [
      { build_mode: 'straight', transport_mode: 'foot' },
      { build_mode: 'straight', transport_mode: 'foot' },
    ],
  });
  const publications = application.get(PublicationService);
  const operation = await publications.publish(editor, trip.id, randomUUID(), {
    trip_revision_id: draft.trip_revision_id,
    routes: [{ day_id: day.day_id, route_id: routeId, route_revision_id: geometry.route_revision_id! }],
    poi_ids: [],
  });
  for (let attempt = 0; attempt < 120; attempt++) {
    const status = await publications.status(editor.userId, trip.id, operation.operation_id);
    if (status.status === 'succeeded') {
      return trip.id;
    }
    if (status.status === 'failed') {
      throw new Error(`Checkout demo publication failed: ${status.code}`);
    }
    await sleep(250);
  }
  throw new Error('Checkout demo publication timed out');
}

const app = await createApplication(
  { logger: ['error', 'warn'] },
  { browserOrigin, secureCookies: false, mailer: { send: async () => {} } },
  { paidDeparturePublication: true },
  { providers: { demManifestPath: '' } },
  undefined,
  { push: {} },
  {},
  { enabled: true, worker: true },
);
app.enableShutdownHooks();
try {
  await app.init();
  const trip = await prepareTrip(app);
  await app.listen(bffPort, '127.0.0.1');
  process.stdout.write(`Checkout demo: ${browserOrigin}/catalog/${trip}\n`);
}
catch (error) {
  await app.close();
  throw error;
}
