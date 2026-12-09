import {
  onScopeDispose,
  shallowRef,
} from 'vue';
import { describeEditorError } from '@fsd/features/edit-route';
import { editorApi } from '@fsd/shared/api';
import type {
  PoiSearchHit,
  PoiSearchQuery,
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

function geographicQuery(bounds: MapBounds, wholeMap: boolean): Pick<PoiSearchQuery, 'bbox' | 'near'> {
  const [west, south, east, north] = unwrapMapBounds(bounds);
  const center = (west + east) / 2;
  const [longitude] = normalizeMapBounds([center, south, center, north]);
  return { ...(wholeMap ? {} : { bbox: [...bounds] }), near: `${longitude},${(south + north) / 2}` };
}

export function useRoutePoiSearch(tripId: () => string) {
  const model = shallowRef<EditorPoiSearchModel | null>(null);
  let hits = new Map<string, PoiSearchHit>();
  let bounds: MapBounds | undefined;
  let request: AbortController | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let suggest: ((signal: AbortSignal) => Promise<PoiSearchHit[]>) | undefined;

  function cancelSearch() {
    clearTimeout(debounce);
    request?.abort();
  }

  function close() {
    cancelSearch();
    model.value = null;
    hits.clear();
    suggest = undefined;
  }

  function open(area: MapBounds, suggestions?: (signal: AbortSignal) => Promise<PoiSearchHit[]>) {
    close();
    bounds = area;
    suggest = suggestions;
    model.value = {
      query: '',
      scope: 'global',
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
        hits = new Map(items.map(item => [item.poi.poi_id, item]));
        model.value = { ...model.value, status: 'ready', items: [...hits.values()].map(editorPoiMatch) };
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
      const { items } = await editorApi.searchPois({
        q: input.query.trim(),
        scope: input.scope,
        trip_id: tripId(),
        ...geographicQuery(bounds, input.wholeMap),
      }, signal);
      if (!signal.aborted) {
        hits = new Map(items.map(item => [item.poi.poi_id, item]));
        model.value = { ...input, status: 'ready', items: [...hits.values()].map(editorPoiMatch) };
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
    hits.clear();
    const query = input.query.trim();
    if ([...query].length < 2) {
      model.value = { ...input, status: 'idle', items: [] };
      return;
    }
    model.value = { ...input, status: 'loading', items: [] };
    debounce = setTimeout(() => {
      void search(input);
    }, 220);
  }

  function retry() {
    const current = model.value;
    if (current?.status === 'error') {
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
    hits.delete(id);
    if (model.value) {
      model.value = {
        ...model.value,
        items: model.value.items.filter(item => item.id !== id),
        pendingId: undefined,
        actionIssue: issue,
      };
    }
  }

  onScopeDispose(close);
  return {
    model,
    open,
    close,
    change,
    retry,
    attachPending,
    discardHit,
    hit: (id: string) => hits.get(id),
  };
}
