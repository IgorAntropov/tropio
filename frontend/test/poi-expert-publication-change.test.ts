import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import { poiPublicationsApi } from '../src/shared/api/poi-publications';

const { request, revision, sessionEvents } = vi.hoisted(() => ({
  request: vi.fn(),
  revision: vi.fn(),
  sessionEvents: new EventTarget(),
}));

vi.mock('../src/shared/api/identity', () => ({
  identityApi: { me: async () => ({ csrf_token: 'csrf' }) },
  identityRequest: request,
}));
vi.mock('../src/shared/api/session-store', () => ({ browserSession: { revision }, sessionEvents }));

const poiId = '697c84bd-7dde-4f06-908d-a966e4d8ed80';
const workflowRevision = '7ed2ce8f-b4f4-41a8-be8c-5aa5ee4b3022';

beforeEach(() => {
  request.mockReset();
  revision.mockReset().mockReturnValue(1);
});

it('invalidates the personal overview after the BFF confirms withdrawal', async () => {
  const changed = vi.fn();
  sessionEvents.addEventListener('overview-changed', changed);
  try {
    const response = Promise.withResolvers<{ has_publication: boolean }>();
    request.mockReturnValueOnce(response.promise);
    const withdrawn = poiPublicationsApi.withdraw(poiId, workflowRevision, 'request-key');
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith(`/pois/${poiId}/publication/withdraw`, expect.objectContaining({
      body: { workflow_revision_id: workflowRevision },
      method: 'POST',
    })));
    expect(changed).not.toHaveBeenCalled();
    response.resolve({ has_publication: false });
    await withdrawn;
    expect(changed).toHaveBeenCalledTimes(1);
  }
  finally {
    sessionEvents.removeEventListener('overview-changed', changed);
  }
});

it('does not invalidate the next account when a withdrawal from the previous session returns late', async () => {
  const changed = vi.fn();
  sessionEvents.addEventListener('overview-changed', changed);
  try {
    const response = Promise.withResolvers<{ has_publication: boolean }>();
    request.mockReturnValueOnce(response.promise);
    const withdrawn = poiPublicationsApi.withdraw(poiId, workflowRevision, 'request-key');
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    revision.mockReturnValue(2);
    response.resolve({ has_publication: false });
    await withdrawn;
    expect(changed).not.toHaveBeenCalled();
  }
  finally {
    sessionEvents.removeEventListener('overview-changed', changed);
  }
});
