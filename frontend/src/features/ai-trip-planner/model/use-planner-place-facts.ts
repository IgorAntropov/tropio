import {
  ref,
  shallowReactive,
  watch,
} from 'vue';
import {
  aiTripApi,
  identityApi,
} from '@fsd/shared/api';
import type {
  AiTripPlaceFacts,
  AiTripPreview,
} from '@fsd/shared/api';

const partialStopRetryMs = 15_000;

function completeStopFacts(facts?: AiTripPlaceFacts) {
  return Boolean(facts?.overture_match && facts.description && facts.photos?.length);
}

async function readPlaceFacts(versionToken: string, signal: AbortSignal, placeId?: string) {
  const { csrf_token: csrf } = await identityApi.me(signal);
  const { places } = await aiTripApi.readPlaces({ version_token: versionToken, place_id: placeId }, { csrf, signal });
  return places;
}

export function usePlannerPlaceFacts(getPreview: () => AiTripPreview | null, getStop: () => string | undefined) {
  const placeFacts = shallowReactive(new Map<string, AiTripPlaceFacts>());
  const stopRetryAt = new Map<string, number>();
  const nearbyState = ref<'idle' | 'pending' | 'error'>('idle');
  const stopState = ref<'idle' | 'pending' | 'error'>('idle');

  watch(getPreview, async (preview, _, onCleanup) => {
    placeFacts.clear();
    stopRetryAt.clear();
    const suggestedIds = new Set(preview?.days.flatMap(day => day.suggestions?.map(place => place.id) ?? []));
    nearbyState.value = 'idle';
    if (!preview || !suggestedIds.size) {
      return;
    }
    nearbyState.value = 'pending';
    const request = new AbortController();
    onCleanup(() => request.abort());
    const { signal } = request;
    try {
      const places = await readPlaceFacts(preview.version_token, signal);
      if (signal.aborted) {
        return;
      }
      for (const facts of places) {
        if (suggestedIds.has(facts.id)) {
          placeFacts.set(facts.id, facts);
        }
      }
      nearbyState.value = 'idle';
    }
    catch {
      if (!signal.aborted) {
        nearbyState.value = 'error';
      }
    }
  });

  watch([getPreview, getStop], async ([preview, id], _, onCleanup) => {
    stopState.value = 'idle';
    if (!preview || !id || completeStopFacts(placeFacts.get(id)) || Date.now() < (stopRetryAt.get(id) ?? 0)) {
      return;
    }
    stopState.value = 'pending';
    const request = new AbortController();
    onCleanup(() => request.abort());
    const { signal } = request;
    try {
      const places = await readPlaceFacts(preview.version_token, signal, id);
      if (signal.aborted) {
        return;
      }
      const facts = places.find(place => place.id === id);
      if (facts) {
        placeFacts.set(id, facts);
      }
      if (!completeStopFacts(facts)) {
        stopRetryAt.set(id, Date.now() + partialStopRetryMs);
      }
      stopState.value = 'idle';
    }
    catch {
      if (!signal.aborted) {
        stopState.value = 'error';
      }
    }
  });

  return { placeFacts, nearbyState, stopState };
}
