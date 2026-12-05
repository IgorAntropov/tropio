import {
  computed,
  nextTick,
  shallowRef,
  watch,
} from 'vue';
import type { Ref } from 'vue';

export const routeSchemeWindowLimit = 100;

const estimate = 58;
const overscan = 8;

type Viewport = { start: number; end: number; element: HTMLElement | null };

function scrollContainer(list: HTMLElement) {
  for (let element: HTMLElement | null = list; element; element = element.parentElement) {
    if (['auto', 'scroll', 'overlay'].includes(getComputedStyle(element).overflowY)) {
      return element;
    }
  }
  return null;
}

function readViewport(list: HTMLElement): Viewport | undefined {
  const origin = list.firstElementChild;
  if (!origin || !list.clientWidth) {
    return;
  }
  const element = scrollContainer(list);
  const top = element ? element.getBoundingClientRect().top + element.clientTop : 0;
  const bottom = element ? top + element.clientHeight : window.innerHeight;
  const listTop = origin.getBoundingClientRect().top;
  return {
    element,
    start: Math.max(0, top) - listTop,
    end: Math.min(window.innerHeight, bottom) - listTop,
  };
}

function rowAt(offsets: readonly number[], position: number) {
  let first = 0;
  let last = Math.max(0, offsets.length - 2);
  while (first < last) {
    const middle = Math.ceil((first + last) / 2);
    if (offsets[middle]! <= position) {
      first = middle;
    }
    else {
      last = middle - 1;
    }
  }
  return first;
}

function scrollToBounds(view: Viewport, start: number, end: number) {
  const delta = start < view.start || end - start > view.end - view.start
    ? start - view.start
    : Math.max(0, end - view.end);
  if (delta) {
    (view.element ?? window).scrollBy({ top: delta, behavior: 'instant' });
  }
}

export function useRouteSchemeWindow(list: Readonly<Ref<HTMLOListElement | null>>, keys: Readonly<Ref<readonly string[]>>) {
  const active = computed(() => keys.value.length > routeSchemeWindowLimit);
  const viewport = shallowRef({ start: 0, end: 720 });
  const heights = shallowRef(new Map<string, number>());
  const offsets = computed(() => {
    const result = [0];
    if (active.value) {
      for (const key of keys.value) {
        result.push(result[result.length - 1]! + (heights.value.get(key) ?? estimate));
      }
    }
    return result;
  });
  const total = computed(() => offsets.value.at(-1)!);
  const range = computed(() => active.value
    ? {
        from: Math.max(0, rowAt(offsets.value, viewport.value.start) - overscan),
        to: Math.min(keys.value.length, rowAt(offsets.value, viewport.value.end) + 1 + overscan),
      }
    : { from: 0, to: keys.value.length });

  function refresh() {
    const current = list.value && readViewport(list.value);
    if (current) {
      viewport.value = current;
    }
  }

  async function reveal(index: number, signal?: AbortSignal) {
    const element = list.value;
    const before = element && readViewport(element);
    if (!element || !before || signal?.aborted) {
      return;
    }
    scrollToBounds(before, offsets.value[index]!, offsets.value[index + 1]!);
    refresh();
    await nextTick();
    if (element !== list.value || !active.value || signal?.aborted) {
      return;
    }

    const row = element.querySelector<HTMLElement>(`li[aria-posinset="${index + 1}"]`);
    const after = readViewport(element);
    if (row && after && element.firstElementChild) {
      const origin = element.firstElementChild.getBoundingClientRect().top;
      const rect = row.getBoundingClientRect();
      scrollToBounds(after, rect.top - origin, rect.bottom - origin);
      refresh();
    }
    return row;
  }

  function measureRows(rows: Iterable<HTMLElement>) {
    let measured: Map<string, number> | undefined;
    for (const row of rows) {
      const key = row.dataset.rowKey;
      const height = row.offsetHeight;
      if (key && height && (heights.value.get(key) ?? estimate) !== height) {
        measured ??= new Map(heights.value);
        measured.set(key, height);
      }
    }
    return measured;
  }

  async function prepareScrollAnchor(index: number, signal: AbortSignal) {
    const element = list.value;
    if (!element || !await reveal(index, signal) || signal.aborted || element !== list.value) {
      return;
    }
    const measured = measureRows(element.querySelectorAll<HTMLElement>('li[data-row-key]'));
    if (measured) {
      heights.value = measured;
      await nextTick();
    }
  }

  watch(keys, (next) => {
    if (heights.value.size) {
      const present = new Set(next);
      heights.value = new Map([...heights.value].filter(([key]) => present.has(key)));
    }
  });

  watch([list, active], ([element, enabled], _, cleanup) => {
    if (!element || !enabled) {
      return;
    }
    let frame = 0;
    let width = element.clientWidth;
    let scrollHost: HTMLElement | null = null;
    const observed = new Set<HTMLElement>();
    const bounds = new ResizeObserver(() => {
      if (element.clientWidth && width !== element.clientWidth) {
        width = element.clientWidth;
        heights.value = new Map();
      }
      schedule();
    });
    const sizes = new ResizeObserver((entries) => {
      const measured = measureRows(entries.map(({ target }) => target as HTMLElement));
      if (measured) {
        const current = readViewport(element);
        const anchor = current && current.start > 0 && current.start < total.value
          ? rowAt(offsets.value, current.start)
          : 0;
        const previous = offsets.value[anchor]!;
        heights.value = measured;
        const shift = offsets.value[anchor]! - previous;
        if (shift && current) {
          void nextTick(() => {
            if (element.isConnected) {
              (current.element ?? window).scrollBy({ top: shift, behavior: 'instant' });
              schedule();
            }
          });
        }
        schedule();
      }
    });
    const bindRows = () => {
      const current = new Set(element.querySelectorAll<HTMLElement>('li[data-row-key]'));
      for (const row of observed) {
        if (!current.has(row)) {
          sizes.unobserve(row);
          observed.delete(row);
        }
      }
      for (const row of current) {
        if (!observed.has(row)) {
          sizes.observe(row);
          observed.add(row);
        }
      }
    };
    const mutations = new MutationObserver(bindRows);

    const measure = () => {
      frame = 0;
      const current = readViewport(element);
      if (current) {
        if (current.element !== scrollHost) {
          if (scrollHost && scrollHost !== element) {
            bounds.unobserve(scrollHost);
          }
          scrollHost = current.element;
          if (scrollHost && scrollHost !== element) {
            bounds.observe(scrollHost);
          }
        }
        viewport.value = current;
      }
    };

    function schedule() {
      if (!frame) {
        frame = window.requestAnimationFrame(measure);
      }
    }

    bounds.observe(element);
    mutations.observe(element, { childList: true });
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    bindRows();
    measure();

    cleanup(() => {
      window.cancelAnimationFrame(frame);
      bounds.disconnect();
      sizes.disconnect();
      mutations.disconnect();
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    });
  }, { flush: 'post' });

  return {
    active,
    offsets,
    prepareScrollAnchor,
    range,
    reveal,
    total,
  };
}
