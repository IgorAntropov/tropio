import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import { usePoiSaveRemoval } from './use-poi-save-removal';

const { set, PoiSaveCollectionsChanged } = vi.hoisted(() => ({
  set: vi.fn(),
  PoiSaveCollectionsChanged: class extends Error {
    constructor(readonly count: number, readonly token: string) {
      super('Collections changed');
    }
  },
}));

vi.mock('@fsd/shared/api', () => ({
  canRetryRead: () => false,
  readFailureStatus: () => 400,
}));
vi.mock('@fsd/shared/api/poi-saves', () => ({
  PoiSaveCollectionsChanged,
  poiSavesApi: { set },
}));

beforeEach(() => set.mockReset());

it('waits for another explicit confirmation after the server changes the collection count to zero', async () => {
  const firstToken = 'a'.repeat(64);
  const nextToken = 'b'.repeat(64);
  set
    .mockRejectedValueOnce(new PoiSaveCollectionsChanged(2, firstToken))
    .mockRejectedValueOnce(new PoiSaveCollectionsChanged(0, nextToken))
    .mockResolvedValueOnce({ saved: false });
  const { warning, confirm, remove } = usePoiSaveRemoval();
  const operation = remove('poi', 'owner', new AbortController().signal, 'Белое озеро');
  await vi.waitFor(() => expect(warning.value?.count).toBe(2));
  expect(set).toHaveBeenCalledTimes(1);
  confirm();
  await vi.waitFor(() => expect(warning.value).toMatchObject({ count: 0, pending: false, changed: true }));
  expect(set).toHaveBeenCalledTimes(2);
  expect(set.mock.calls[1]?.[4]).toBe(firstToken);
  confirm();
  await expect(operation).resolves.toBe(true);
  expect(set.mock.calls[2]?.[4]).toBe(nextToken);
  expect(warning.value).toBeUndefined();
});

it('closes the confirmation when the session or route cancels the request', async () => {
  set
    .mockRejectedValueOnce(new PoiSaveCollectionsChanged(2, 'a'.repeat(64)));
  const { warning, confirm, remove } = usePoiSaveRemoval();
  const controller = new AbortController();
  const operation = remove('poi', 'owner', controller.signal, 'Белое озеро');
  await vi.waitFor(() => expect(warning.value?.count).toBe(2));
  controller.abort();
  confirm();
  await expect(operation).resolves.toBe(false);
  expect(set).toHaveBeenCalledTimes(1);
  expect(warning.value).toBeUndefined();
});
