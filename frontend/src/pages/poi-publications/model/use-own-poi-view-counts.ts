import {
  computed,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { readFailureStatus } from '@fsd/shared/api';
import { poiViewsApi } from '@fsd/shared/api/poi-views';

const batchSize = 50;
const emptyCounts = new Map<string, number | null>();

export function useOwnPoiViewCounts(ids: () => readonly string[], active: () => boolean, viewerId: () => string | null) {
  const statistics = shallowRef<{ viewer: string; counts: Map<string, number | null> }>();
  const counts = computed(() => {
    const current = statistics.value;
    return active() && current && current.viewer === viewerId() ? current.counts : emptyCounts;
  });
  const loading = ref(false);
  const issue = ref<number>();
  const attempt = ref(0);

  onMounted(() => {
    watch([ids, active, viewerId, attempt], async ([places, visible, viewer], _, cleanup) => {
      loading.value = false;
      issue.value = undefined;
      if (!visible || !viewer || !places.length) {
        statistics.value = undefined;
        return;
      }

      const missing = [...new Set(places)].filter(id => !counts.value.has(id));
      if (!missing.length) {
        return;
      }

      const request = new AbortController();
      cleanup(() => request.abort());
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]);
      const current = () => !request.signal.aborted && active() && viewer === viewerId() && places === ids();
      loading.value = true;
      try {
        for (let offset = 0; offset < missing.length; offset += batchSize) {
          const batch = missing.slice(offset, offset + batchSize);
          const { items } = await poiViewsApi.listOwn(batch, signal);
          if (!current()) {
            return;
          }
          signal.throwIfAborted();
          const next = new Map(counts.value);
          for (const item of items) {
            next.set(item.poi_id, item.views);
          }
          statistics.value = { viewer, counts: next };
        }
      }
      catch (error) {
        if (current()) {
          issue.value = readFailureStatus(error);
        }
      }
      finally {
        if (current()) {
          loading.value = false;
        }
      }
    }, { immediate: true, flush: 'post' });
  });

  return {
    counts,
    loading,
    issue,
    retry() {
      attempt.value++;
    },
  };
}
