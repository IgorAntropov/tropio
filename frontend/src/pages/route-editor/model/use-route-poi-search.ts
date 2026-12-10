import {
  onScopeDispose,
  shallowRef,
} from 'vue';
import { describeEditorError } from '@fsd/features/edit-route';
import { editorApi } from '@fsd/shared/api';
import type {
  PoiSearchHit,
  PoiSearchQuery,
  TripPlaceSearchHit,
} from '@fsd/shared/api';
import {
  normalizeMapBounds,
  unwrapMapBounds,
} from '@fsd/shared/map';
import type { MapBounds } from '@fsd/shared/map';
import type {
  EditorPoiMatch,
  EditorPoiSearchModel,
} from '@fsd/widgets/route-editor';

type SearchInput = Pick<EditorPoiSearchModel, 'query' | 'scope' | 'wholeMap'>;

export function editorPoiMatch({ poi, category_label, distance_m, in_trip }: PoiSearchHit): EditorPoiMatch {
  return {
    id: poi.poi_id,
    name: poi.name,
    position: poi.position,
    categoryLabel: category_label,
    distanceMeters: distance_m,
    inTrip: in_trip,
  };
}

function editorPlaceMatch(item: TripPlaceSearchHit): EditorPoiMatch {
  return {
    id: item.kind === 'external' ? item.result_key : item.poi_id,
    name: item.name,
    position: item.position,
    categoryLabel: item.category_label,
    inTrip: item.kind === 'poi' && item.in_trip,
    locationLabel: item.address || item.region,
    ...(item.kind === 'external' && { source: item.source }),
  };
}

function editorPoiMatches(items: PoiSearchHit[]) {
  return [...new Map(items.map(item => [item.poi.poi_id, item])).values()].map(editorPoiMatch);
}

function geographicQuery(bounds: MapBounds, wholeMap: boolean): Pick<PoiSearchQuery, 'bbox' | 'near'> {
  const [west, south, east, north] = unwrapMapBounds(bounds);
  const center = (west + east) / 2;
  const [longitude] = normalizeMapBounds([center, south, center, north]);
  return { ...(wholeMap ? {} : { bbox: [...bounds] }), near: `${longitude},${(south + north) / 2}` };
}

export function useRoutePoiSearch(tripId: () => string) {
  const model = shallowRef<EditorPoiSearchModel | null>(null);
  let bounds: MapBounds | undefined;
  let request: AbortController | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let suggest: ((signal: AbortSignal) => Promise<PoiSearchHit[]>) | undefined;

  function cancelSearch() {
    clearTimeout(debounce);
    request?.abort();
    debounce = undefined;
    request = undefined;
  }

  function close() {
    cancelSearch();
    model.value = null;
    suggest = undefined;
  }

  function open(area: MapBounds, suggestions?: (signal: AbortSignal) => Promise<PoiSearchHit[]>) {
    close();
    bounds = area;
    suggest = suggestions;
    model.value = {
      query: '',
      scope: suggestions ? 'global' : 'all',
      wholeMap: false,
      status: suggestions ? 'loading' : 'idle',
      items: [],
      suggested: Boolean(suggestions),
    };
    if (suggestions) {
      void loadSuggestions(suggestions);
    }
  }

  async function loadSuggestions(suggest: (signal: AbortSignal) => Promise<PoiSearchHit[]>) {
    const { signal } = request = new AbortController();
    try {
      const items = await suggest(signal);
      if (!signal.aborted && model.value) {
        model.value = { ...model.value, status: 'ready', items: editorPoiMatches(items) };
      }
    }
    catch (error) {
      if (!signal.aborted && model.value) {
        model.value = {
          ...model.value,
          status: 'error',
          issue: describeEditorError(error),
          items: [],
        };
      }
    }
  }

  async function search(input: SearchInput) {
    if (!bounds) {
      return;
    }
    const { signal } = request = new AbortController();
    try {
      const q = input.query.trim();
      const trip = tripId();
      if (input.scope === 'all') {
        const { near } = geographicQuery(bounds, true);
        const { items, external_status } = await editorApi.searchTripPlaces(trip, { q, near }, signal);
        if (!signal.aborted) {
          model.value = {
            ...input,
            status: 'ready',
            items: items.map(editorPlaceMatch),
            externalStatus: external_status,
          };
        }
        return;
      }
      const { items } = await editorApi.searchPois({
        q,
        scope: input.scope,
        trip_id: trip,
        ...geographicQuery(bounds, input.wholeMap),
      }, signal);
      if (!signal.aborted) {
        model.value = { ...input, status: 'ready', items: editorPoiMatches(items) };
      }
    }
    catch (error) {
      if (!signal.aborted) {
        model.value = {
          ...input,
          status: 'error',
          issue: describeEditorError(error),
          items: [],
        };
      }
    }
  }

  function change(input: SearchInput) {
    if (!model.value || model.value.pendingId) {
      return;
    }
    cancelSearch();
    const query = input.query.trim();
    if ([...query].length < 2) {
      model.value = { ...input, status: 'idle', items: [] };
      return;
    }
    model.value = { ...input, status: 'loading', items: [] };
    debounce = setTimeout(() => {
      debounce = undefined;
      void search(input);
    }, 220);
  }

  function submit() {
    const current = model.value;
    if (!current || current.pendingId || [...current.query.trim()].length < 2) {
      return;
    }
    if (current.status === 'loading' && !debounce) {
      return;
    }
    const { query, scope, wholeMap } = current;
    cancelSearch();
    model.value = {
      query,
      scope,
      wholeMap,
      status: 'loading',
      items: [],
    };
    void search({ query, scope, wholeMap });
  }

  function retry() {
    const current = model.value;
    if (current && !current.pendingId && (current.status === 'error' || current.externalStatus === 'partial' || current.externalStatus === 'unavailable')) {
      if (current.suggested && suggest) {
        model.value = { ...current, status: 'loading', issue: undefined };
        void loadSuggestions(suggest);
        return;
      }
      change({ query: current.query, scope: current.scope, wholeMap: current.wholeMap });
    }
  }

  function attachPending(id?: string, issue?: string) {
    if (model.value) {
      model.value = { ...model.value, pendingId: id, actionIssue: issue };
    }
  }

  function discardHit(id: string, issue: string) {
    if (model.value) {
      model.value = {
        ...model.value,
        items: model.value.items.filter(item => item.id !== id),
        pendingId: undefined,
        actionIssue: issue,
      };
    }
  }

  function findMatch(id: string) {
    return model.value?.items.find(item => item.id === id);
  }

  async function resolveMatch(id: string, signal: AbortSignal) {
    const current = model.value;
    const match = findMatch(id);
    if (!current || !match || match.source === 'osm') {
      return match;
    }
    const result = await editorApi.readTripPlaceSearchPoi(tripId(), id, current.scope, signal);
    return { ...match, position: result.position, inTrip: result.in_trip };
  }

  onScopeDispose(close);
  return {
    model,
    open,
    close,
    change,
    submit,
    retry,
    attachPending,
    discardHit,
    findMatch,
    resolveMatch,
  };
}
