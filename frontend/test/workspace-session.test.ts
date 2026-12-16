import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { ref } from 'vue';
import {
  createMemoryHistory,
  createRouter,
} from 'vue-router';
import {
  beginWorkspaceNavigation,
  verifyWorkspaceSession,
} from '../app/composables/useWorkspaceSession';
import {
  getWorkspaceSessionStatus,
  mayCheckWorkspaceSession,
  organizationReturnPath,
  participationReturnPath,
  savedPoisLocation,
  savedPoisReturnPath,
  workspaceReturnPath,
} from '../src/shared/session';

vi.mock('@fsd/shared/session', () => import('../src/shared/session'));
vi.mock('@fsd/shared/api', () => import('../src/shared/api'));
afterEach(() => vi.unstubAllGlobals());

describe('workspace sessions', () => {
  it('keeps the current catalog shell on a temporary identity failure and clears it on a confirmed guest response', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/catalog', component: {}, meta: { publicWorkspace: true } }],
    });
    const route = router.resolve('/catalog');
    const app = {};
    const confirmed = ref<boolean | null>(null);
    const request = vi.fn();
    vi.stubGlobal('useNuxtApp', () => app);
    vi.stubGlobal('useRequestFetch', () => request);
    vi.stubGlobal('useState', () => confirmed);
    beginWorkspaceNavigation(route);

    request.mockRejectedValueOnce(new TypeError('Disconnected'));
    expect(await verifyWorkspaceSession(route)).toBe('unavailable');
    expect(confirmed.value).toBe(false);

    confirmed.value = true;
    request.mockRejectedValueOnce(new TypeError('Disconnected'));
    expect(await verifyWorkspaceSession(route)).toBe('unavailable');
    expect(confirmed.value).toBe(true);

    request.mockImplementationOnce(async (_path, { onResponse }) => {
      onResponse({ response: { status: 401, _data: { code: 'SESSION_REQUIRED' } } });
    });
    expect(await verifyWorkspaceSession(route)).toBe('guest');
    expect(confirmed.value).toBe(false);
  });

  it('distinguishes a verified BFF session, a guest, and a dependency failure', () => {
    expect(getWorkspaceSessionStatus(200, { id: 'account-id' })).toBe('authenticated');
    expect(getWorkspaceSessionStatus(401, { code: 'SESSION_REQUIRED' })).toBe('guest');
    expect(getWorkspaceSessionStatus(401, { code: 'INVALID_CREDENTIALS' })).toBe('unavailable');
    expect(getWorkspaceSessionStatus(503, { code: 'DEPENDENCY_UNAVAILABLE' })).toBe('unavailable');
    expect(getWorkspaceSessionStatus(200, {})).toBe('unavailable');
  });

  it('only probes SSR requests carrying the scoped BFF cookie', () => {
    expect(mayCheckWorkspaceSession('other=1; tropio_session=present')).toBe(true);
    expect(mayCheckWorkspaceSession('tropio_session=')).toBe(false);
    expect(mayCheckWorkspaceSession('tropio_registration=present')).toBe(false);
    expect(mayCheckWorkspaceSession('old_tropio_session=present')).toBe(false);
    expect(mayCheckWorkspaceSession(undefined)).toBe(false);
  });

  it('preserves both addressed invitation UUIDs when returning from sign in', () => {
    const invitation = 'dfa44e21-dd34-4c96-89f4-2b3c50bdd428';
    const notification = 'b98ac081-4faf-49d2-b072-11c62ae6a292';
    const card = `/trip-friend-invitations/${invitation}`;
    const fromNotification = `${card}?notificationId=${notification}`;

    expect(workspaceReturnPath(card)).toBe(card);
    expect(workspaceReturnPath(fromNotification)).toBe(fromNotification);
    expect(participationReturnPath(card)).toBe(card);
    expect(participationReturnPath(fromNotification)).toBe(fromNotification);

    const upperCaseIds = `/trip-friend-invitations/${invitation.toUpperCase()}?notificationId=${notification.toUpperCase()}`;
    expect(workspaceReturnPath(upperCaseIds)).toBe(upperCaseIds);
    expect(participationReturnPath(upperCaseIds)).toBe(upperCaseIds);
  });

  it('only accepts an exact local invitation path and one valid notification UUID', () => {
    const invitation = 'dfa44e21-dd34-4c96-89f4-2b3c50bdd428';
    const notification = 'b98ac081-4faf-49d2-b072-11c62ae6a292';
    const card = `/trip-friend-invitations/${invitation}`;

    for (const invalid of [
      `/trip-friend-invitations/invalid?notificationId=${notification}`,
      `${card}?notificationId=invalid`,
      `${card}?notificationId=`,
      `${card}?notificationid=${notification}`,
      `${card}?notificationId=${notification}&notificationId=${notification}`,
      `${card}?notificationId=${notification}&next=/catalog`,
      `${card}?notificationId=${notification}#notification`,
      `${card}?notificationId=${notification}\n`,
      `${card}/extra?notificationId=${notification}`,
      `//other.test${card}?notificationId=${notification}`,
      `https://other.test${card}?notificationId=${notification}`,
      [`${card}?notificationId=${notification}`],
    ]) {
      expect(workspaceReturnPath(invalid)).toBeUndefined();
      expect(participationReturnPath(invalid)).toBeUndefined();
    }
  });

  it('returns to a POI card, its report status, or the moderation queue after sign in', () => {
    const id = 'dfa44e21-dd34-4c96-89f4-2b3c50bdd428';
    expect(workspaceReturnPath(`/pois/${id}`)).toBe(`/pois/${id}`);
    expect(workspaceReturnPath(`/pois/${id}#report-duplicate`)).toBe(`/pois/${id}#report-duplicate`);
    expect(workspaceReturnPath(`/poi-duplicate-reports/${id}`)).toBe(`/poi-duplicate-reports/${id}`);
    expect(workspaceReturnPath('/moderation/poi-duplicates')).toBe('/moderation/poi-duplicates');
    expect(workspaceReturnPath(`/poi-reports/${id}`)).toBe(`/poi-reports/${id}`);
    expect(workspaceReturnPath('/moderation/poi-reports')).toBe('/moderation/poi-reports');
    expect(workspaceReturnPath('/poi-reports/invalid')).toBeUndefined();
    expect(workspaceReturnPath(`//example.test/poi-reports/${id}`)).toBeUndefined();
    expect(workspaceReturnPath('/poi-duplicate-reports/invalid')).toBeUndefined();
    expect(workspaceReturnPath(`//example.test/poi-duplicate-reports/${id}`)).toBeUndefined();
  });

  it('returns focus to the author subscription action on a local place or author profile', () => {
    const id = 'dfa44e21-dd34-4c96-89f4-2b3c50bdd428';
    const place = `/pois/${id}#poi-author-subscription`;
    const author = `/organizers/${id}#poi-author-subscription`;
    for (const target of [place, author]) {
      expect(workspaceReturnPath(target)).toBe(target);
      expect(participationReturnPath(target)).toBe(target);
      expect(workspaceReturnPath(`//example.test${target}`)).toBeUndefined();
    }
    expect(workspaceReturnPath(author.replace('#', '?next=//example.test#'))).toBeUndefined();
  });

  it('returns to an exact local saved-place collection and map view', () => {
    const collection = 'a1000000-0000-4000-8000-000000000001';
    const path = `/pois/manage?section=saved&collection=${collection}&view=map`;
    expect(savedPoisLocation(collection, 'map')).toBe(path);
    expect(savedPoisReturnPath(path)).toBe(path);
    expect(savedPoisReturnPath(`/pois/manage?view=list&collection=${collection.toUpperCase()}&section=saved`))
      .toBe(savedPoisLocation(collection));
    for (const invalid of [
      '//other.example/pois/manage?section=saved',
      '/pois/manage?section=saved&collection=unknown',
      '/pois/manage?section=saved&view=other',
      `${path}&collection=${collection}`,
      `${path}#other`,
      `${path}&returnTo=/login`,
      '/pois/manage?section=mine',
    ]) {
      expect(savedPoisReturnPath(invalid)).toBeUndefined();
    }
  });

  it('retains only an implemented, local workspace destination', () => {
    const trip = 'dfa44e21-dd34-4c96-89f4-2b3c50bdd428';
    const day = '549502be-2927-4a52-a1f8-272836a0413a';
    const route = `/trips/${trip}/days/${day}/route?from=map#current`;

    expect(workspaceReturnPath(route)).toBe(route);
    expect(workspaceReturnPath('/trips?new=1')).toBe('/trips?new=1');
    expect(workspaceReturnPath('/map')).toBe('/map');
    expect(workspaceReturnPath('/profile/friends?tab=sent')).toBe('/profile/friends?tab=sent');
    expect(workspaceReturnPath('/profile/unimplemented')).toBeUndefined();
    expect(workspaceReturnPath(`/organizers/${trip}`)).toBe(`/organizers/${trip}`);
    expect(workspaceReturnPath(`/organizers/${trip}/extra`)).toBeUndefined();
    expect(workspaceReturnPath(`/organizers/${trip}?next=/login`)).toBeUndefined();
    expect(workspaceReturnPath('/chats')).toBe('/chats');
    expect(workspaceReturnPath(`/chats/${trip}`)).toBe(`/chats/${trip}`);
    expect(workspaceReturnPath(`/chats/${trip}/extra`)).toBeUndefined();
    expect(workspaceReturnPath('/chats/unimplemented')).toBeUndefined();
    expect(workspaceReturnPath('/notifications')).toBe('/notifications');
    expect(workspaceReturnPath('/notifications/unimplemented')).toBeUndefined();
    expect(workspaceReturnPath(`/catalog/${trip}#participation`)).toBe(`/catalog/${trip}#participation`);
    expect(workspaceReturnPath('/catalog/no-id#participation')).toBeUndefined();
    expect(workspaceReturnPath(`/catalog/${trip}?next=/login#participation`)).toBeUndefined();
    expect(workspaceReturnPath(`https://other.test/catalog/${trip}#participation`)).toBeUndefined();
    expect(workspaceReturnPath(`/invite/${trip}`)).toBe(`/invite/${trip}`);
    expect(workspaceReturnPath(`/invite/${trip}?next=/login`)).toBeUndefined();
    expect(workspaceReturnPath(`/invite/${trip}#participation`)).toBeUndefined();
    expect(workspaceReturnPath(`/invite/${trip}/extra`)).toBeUndefined();
    expect(workspaceReturnPath(`/invite/${trip}%2fextra`)).toBeUndefined();
    expect(workspaceReturnPath(`https://other.test/invite/${trip}`)).toBeUndefined();
    expect(workspaceReturnPath('/login')).toBeUndefined();
    expect(workspaceReturnPath('/api/v1/me')).toBeUndefined();
    expect(workspaceReturnPath('/trips/not-a-uuid')).toBeUndefined();
    expect(workspaceReturnPath('https://other.test/feed')).toBeUndefined();
    expect(workspaceReturnPath('//other.test/feed')).toBeUndefined();
    expect(workspaceReturnPath('/\\other.test/feed')).toBeUndefined();
    expect(workspaceReturnPath(['/map'])).toBeUndefined();
  });

  it('retains the organization context when returning to a departure and rejects unrelated destinations', () => {
    const organization = 'dfa44e21-dd34-4c96-89f4-2b3c50bdd428';
    const template = '549502be-2927-4a52-a1f8-272836a0413a';
    const directory = `/trips/organizations?organization=${organization}`;
    const departure = `/trips/organizations/${organization}/templates/${template}?departure=${template}`;

    expect(workspaceReturnPath(directory)).toBe(directory);
    expect(workspaceReturnPath(departure)).toBe(departure);
    expect(organizationReturnPath(departure)).toBe(departure);
    expect(workspaceReturnPath(`/trips/organizations/${organization}/templates/not-a-uuid`)).toBeUndefined();
    expect(organizationReturnPath('https://other.test' + departure)).toBeUndefined();
    expect(organizationReturnPath('/trips')).toBeUndefined();
  });
});
