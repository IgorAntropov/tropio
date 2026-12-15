import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  shallowRef,
} from 'vue';
import type { Poi } from '@fsd/shared/api/editor';
import { usePrimaryPoi } from './use-primary-poi';

const duplicate: Poi = {
  poi_id: 'fc69e6e9-51c8-4e16-adb4-7a8a74a20de7',
  primary_poi_id: '93922884-acfd-4b59-b637-ebbb7f6849b9',
  name: 'Старая карточка',
  category_id: 'bb229d61-dd85-4d6d-90da-46bb1614edbd',
  position: { lat: 56.48, lon: 84.92 },
  media: [],
};
const primary: Poi = {
  ...duplicate,
  poi_id: '93922884-acfd-4b59-b637-ebbb7f6849b9',
  name: 'Основная карточка',
  position: { lat: 56.5, lon: 84.93 },
  primary_poi_id: undefined,
};

describe('opening the primary POI', () => {
  it('re-reads the public source after loading the primary and returns to the original', async () => {
    const read = vi.fn().mockResolvedValueOnce(primary).mockResolvedValueOnce(duplicate);
    const scope = effectScope();
    const card = scope.run(() => usePrimaryPoi(() => duplicate, read))!;

    await card.openPrimary();
    expect(read).toHaveBeenNthCalledWith(1, primary.poi_id, expect.any(AbortSignal), 'global');
    expect(read).toHaveBeenNthCalledWith(2, duplicate.poi_id, expect.any(AbortSignal), 'global');
    expect(card.displayed.value).toBe(primary);
    card.returnToOriginal();
    expect(card.displayed.value).toBe(duplicate);
    scope.stop();
  });

  it.each([undefined, 'acf860bb-4735-417f-bf26-4d38b3f9466a'])('keeps the original if the last read finds a removed or changed link (%s)', async (primaryId) => {
    const read = vi.fn().mockResolvedValueOnce(primary).mockResolvedValueOnce({ ...duplicate, primary_poi_id: primaryId });
    const scope = effectScope();
    const card = scope.run(() => usePrimaryPoi(() => duplicate, read))!;

    await card.openPrimary();
    expect(read).toHaveBeenCalledTimes(2);
    expect(card.displayed.value).toBe(duplicate);
    expect(card.issue.value).toBe('unavailable');
    scope.stop();
  });

  it('refreshes the open primary card in place and drops it when the source link changes', async () => {
    const updated = { ...primary, name: 'Обновлённая карточка' };
    const read = vi.fn()
      .mockResolvedValueOnce(primary)
      .mockResolvedValueOnce(duplicate)
      .mockResolvedValueOnce(updated)
      .mockResolvedValueOnce(duplicate)
      .mockResolvedValueOnce(updated)
      .mockResolvedValueOnce({ ...duplicate, primary_poi_id: undefined });
    const scope = effectScope();
    const card = scope.run(() => usePrimaryPoi(() => duplicate, read))!;

    await card.openPrimary();
    const refresh = card.refreshPrimary();
    expect(card.displayed.value).toBe(primary);
    await expect(refresh).resolves.toBe(true);
    expect(card.displayed.value).toBe(updated);
    await expect(card.refreshPrimary()).resolves.toBe(false);
    expect(card.displayed.value).toBe(duplicate);
    expect(card.issue.value).toBe('unavailable');
    scope.stop();
  });

  it('keeps the existing primary card after a transient refresh failure or cancellation', async () => {
    const read = vi.fn()
      .mockResolvedValueOnce(primary)
      .mockResolvedValueOnce(duplicate)
      .mockRejectedValueOnce({ status: 503 });
    const scope = effectScope();
    const card = scope.run(() => usePrimaryPoi(() => duplicate, read))!;

    await card.openPrimary();
    await expect(card.refreshPrimary()).resolves.toBe(false);
    expect(card.displayed.value).toBe(primary);
    expect(card.issue.value).toBe('retry');
    await expect(card.refreshPrimary(AbortSignal.abort())).resolves.toBe(false);
    expect(read).toHaveBeenCalledTimes(3);
    scope.stop();
  });

  it('discards a late response after another original card is selected', async () => {
    const input = shallowRef(duplicate);
    const scope = effectScope();
    const read = vi.fn().mockResolvedValueOnce(primary);
    let resolve: (value: Poi) => void = () => undefined;
    read.mockImplementationOnce(() => new Promise<Poi>((done) => {
      resolve = done;
    }));
    const card = scope.run(() => usePrimaryPoi(() => input.value, read))!;

    const pending = card.openPrimary();
    await Promise.resolve();
    input.value = { ...duplicate, poi_id: 'acf860bb-4735-417f-bf26-4d38b3f9466a' };
    resolve(duplicate);
    await pending;

    expect(card.displayed.value).toBe(input.value);
    expect(card.showingPrimary.value).toBe(false);
    expect(card.loading.value).toBe(false);
    scope.stop();
  });
});
