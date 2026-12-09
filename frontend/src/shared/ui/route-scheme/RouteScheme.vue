<script setup lang="ts">
import {
  computed,
  ref,
  useTemplateRef,
  watch,
} from 'vue';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  coordinateLabel,
  distanceLabel,
  transportIcons,
} from './route-scheme';
import { useRouteSchemeWindow } from './route-scheme-window';
import type {
  SchemeGap,
  SchemePoint,
  SchemeScrollPosition,
  SchemeSelection,
  SchemeTrack,
} from './route-scheme';

const props = defineProps<{
  label: string;
  points: readonly SchemePoint[];
  tracks: readonly (SchemeTrack | SchemeGap)[];
  selection?: SchemeSelection | null;
  interactive?: boolean;
  autoRevealSelection?: boolean;
  editLabel?: (name: string) => string;
}>();
const emit = defineEmits<{
  select: [selection: SchemeSelection, invoker: EventTarget | null];
  edit: [selection: SchemeSelection, invoker: EventTarget | null];
}>();
defineSlots<{
  'row-action'?(props: { target: SchemeSelection; label: string; warning?: boolean }): unknown;
  'gap-action'?(props: { gap: SchemeGap }): unknown;
}>();
const list = useTemplateRef<HTMLOListElement>('list');
const focused = ref<string>();
type ObjectRow = {
  target: SchemeSelection;
  label: string;
  number?: number;
  position?: SchemePoint['position'];
  icon?: 'route' | (typeof transportIcons)[keyof typeof transportIcons];
  detail?: string;
  distance?: number;
  warning?: boolean;
};
type Row = ObjectRow | SchemeGap;
const rows = computed(() => {
  const entries: Row[] = [];
  props.points.forEach((point, index) => {
    entries.push({
      target: { type: 'point', id: point.id },
      label: point.label,
      number: index + 1,
      position: point.position,
    });
    const track = props.tracks[index];
    if (track && 'kind' in track) {
      entries.push(track);
    }
    else if (track) {
      entries.push({
        target: { type: 'track', id: track.id },
        label: track.label,
        icon: track.transportMode ? transportIcons[track.transportMode] : 'route',
        detail: track.detail,
        warning: track.warning,
        distance: track.distance,
      });
    }
  });
  return entries;
});
const keys = computed(() => rows.value.map(row => 'kind' in row
  ? `gap:${row.startPointId}:${row.endPointId}`
  : `${row.target.type}:${row.target.id}`));
const { active: windowed, offsets, prepareScrollAnchor, range, reveal, total } = useRouteSchemeWindow(list, keys);
const selectedIndex = computed(() => rows.value.findIndex(row => 'target' in row && selected(row.target)));
const mountedRows = computed(() => {
  const { from, to } = range.value;
  const indices = Array.from({ length: to - from }, (_, index) => from + index);
  if (windowed.value) {
    for (const index of [selectedIndex.value, keys.value.indexOf(focused.value ?? '')]) {
      if (index >= 0 && !indices.includes(index)) {
        indices.push(index);
      }
    }
    indices.sort((left, right) => left - right);
  }
  return indices.map(index => ({ index, row: rows.value[index]!, key: keys.value[index]! }));
});

function selected(target: SchemeSelection) {
  return props.selection?.type === target.type && props.selection.id === target.id;
}
function activate(target: SchemeSelection, event: MouseEvent) {
  if (!props.interactive) {
    return;
  }
  if (props.editLabel && event.detail === 0) {
    emit('edit', target, event.currentTarget);
  }
  else {
    emit('select', target, event.currentTarget);
  }
}
function scrollToSelection() {
  if (windowed.value && selectedIndex.value >= 0) {
    void reveal(selectedIndex.value);
  }
  else {
    list.value?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

function captureScroll(host: HTMLElement): SchemeScrollPosition {
  const top = host.scrollTop;
  if (!top) {
    return { top };
  }
  const viewportTop = host.getBoundingClientRect().top + host.clientTop;
  const row = Array.from(list.value?.querySelectorAll<HTMLElement>('li[data-row-key]') ?? [])
    .find((item) => {
      const bounds = item.getBoundingClientRect();
      return bounds.height > 0 && bounds.bottom > viewportTop && bounds.top < viewportTop + host.clientHeight;
    });
  return row?.dataset.rowKey
    ? { top, anchor: { key: row.dataset.rowKey, offset: row.getBoundingClientRect().top - viewportTop } }
    : { top };
}

async function restoreScroll(host: HTMLElement, position: SchemeScrollPosition, signal: AbortSignal) {
  const element = list.value;
  const anchor = position.anchor;
  const index = anchor ? keys.value.indexOf(anchor.key) : -1;
  if (index >= 0 && windowed.value) {
    await prepareScrollAnchor(index, signal);
  }
  if (signal.aborted || element !== list.value || !host.clientHeight) {
    return;
  }
  const row = anchor && index >= 0 && element?.querySelector(`li[data-row-key="${CSS.escape(anchor.key)}"]`);
  host.scrollTop = row && anchor
    ? host.scrollTop + row.getBoundingClientRect().top - host.getBoundingClientRect().top - host.clientTop - anchor.offset
    : position.top;
}

function setFocused(event: FocusEvent) {
  if (windowed.value && event.target instanceof Element) {
    focused.value = event.target.closest<HTMLElement>('li[data-row-key]')?.dataset.rowKey;
  }
}

function clearFocused(event: FocusEvent) {
  if (!(event.relatedTarget instanceof Node) || !list.value?.contains(event.relatedTarget)) {
    focused.value = undefined;
  }
}

async function navigate(event: KeyboardEvent) {
  if (!windowed.value || event.altKey || event.ctrlKey || event.metaKey || !(event.target instanceof Element)) {
    return;
  }
  const row = event.target.closest<HTMLElement>('li[data-row-key]');
  if (!row) {
    return;
  }
  const index = Number(row.getAttribute('aria-posinset')) - 1;
  const last = rows.value.length - 1;
  const destinations = new Map([
    ['ArrowUp', Math.max(0, index - 1)],
    ['ArrowDown', Math.min(last, index + 1)],
    ['Home', 0],
    ['End', last],
  ]);
  const target = destinations.get(event.key);
  if (target === undefined) {
    return;
  }
  event.preventDefault();
  const item = await reveal(target);
  const control = item?.querySelector<HTMLElement>('button.route-scheme-row, .route-scheme-gap button')
    ?? item?.querySelector<HTMLElement>('.route-scheme-gap');
  control?.focus({ preventScroll: true });
}

watch([list, () => props.selection], () => {
  if (props.interactive && windowed.value && props.autoRevealSelection !== false) {
    scrollToSelection();
  }
}, { flush: 'post' });

defineExpose({ captureScroll, restoreScroll, scrollToSelection });
</script>

<template>
  <ol
    ref="list"
    :aria-keyshortcuts="windowed && interactive ? 'ArrowUp ArrowDown Home End' : undefined"
    :aria-label="label"
    class="route-scheme"
    :class="{ 'route-scheme-static': !interactive, 'route-scheme-windowed': windowed }"
    @focusin="setFocused"
    @focusout="clearFocused"
    @keydown="navigate"
  >
    <li
      v-if="windowed"
      aria-hidden="true"
      class="route-scheme-spacer"
      role="presentation"
      :style="{ blockSize: total + 'px' }"
    />
    <li
      v-for="{ index, row, key } in mountedRows"
      :key="key"
      :aria-posinset="windowed ? index + 1 : undefined"
      :aria-setsize="windowed ? rows.length : undefined"
      :class="{ 'route-scheme-first': index === 0, 'route-scheme-last': index === rows.length - 1 }"
      :data-kind="'kind' in row ? row.kind : row.target.type"
      :data-next-gap="keys[index + 1]?.startsWith('gap:') || undefined"
      :data-row-key="key"
      :data-selected="'target' in row && selected(row.target)"
      :style="windowed ? { '--route-scheme-row-top': offsets[index] + 'px' } : undefined"
    >
      <div v-if="'kind' in row" class="route-scheme-row route-scheme-gap" tabindex="-1">
        <span aria-hidden="true" class="route-scheme-icon route-scheme-gap-icon" />
        <div class="route-scheme-gap-content">
          <strong>{{ row.label }}</strong>
          <slot v-if="interactive" :gap="row" name="gap-action" />
        </div>
      </div>
      <template v-else>
        <component
          :is="interactive ? 'button' : 'div'"
          :aria-pressed="interactive ? selected(row.target) : undefined"
          class="route-scheme-row"
          :type="interactive ? 'button' : undefined"
          @click="activate(row.target, $event)"
          @dblclick="interactive && editLabel && emit('edit', row.target, $event.currentTarget)"
        >
          <span aria-hidden="true" class="route-scheme-icon" :class="{ 'route-scheme-number': row.number }">
            <UiIcon v-if="row.icon" :name="row.icon" />
            <template v-else>{{ row.number }}</template>
          </span>
          <span class="route-scheme-entry">
            <strong>{{ row.label }}</strong>
            <span v-if="row.position">{{ coordinateLabel(row.position) }}</span>
            <span v-else-if="row.detail || row.distance !== undefined" :class="{ 'route-scheme-warning': row.warning }">
              <b v-if="row.distance !== undefined">{{ distanceLabel(row.distance) }}{{ row.detail ? ' · ' : '' }}</b>{{ row.detail }}
            </span>
          </span>
        </component>
        <div v-if="interactive && (editLabel || $slots['row-action'])" class="route-scheme-actions">
          <slot
            :label="row.label"
            name="row-action"
            :target="row.target"
            :warning="row.warning"
          />
          <button
            v-if="editLabel"
            :aria-label="editLabel(row.label)"
            class="tk-button tk-button-text tk-icon-button route-scheme-edit"
            type="button"
            @click="emit('edit', row.target, $event.currentTarget)"
          >
            <UiIcon name="edit" />
          </button>
        </div>
      </template>
    </li>
  </ol>
</template>

<style scoped>
.route-scheme {
  display: grid;
  gap: 0;
  margin: 0;
  padding-block: var(--route-scheme-padding-start, 12px) var(--route-scheme-padding-end, 16px);
  padding-inline: var(--route-scheme-padding-inline, 9px);
  list-style: none;
}

.route-scheme > li {
  position: relative;
}

.route-scheme-windowed {
  position: relative;
  display: block;
  overflow-anchor: none;
}

.route-scheme-windowed > li[data-row-key] {
  position: absolute;
  inset-block-start: calc(var(--route-scheme-padding-start, 12px) + var(--route-scheme-row-top));
  inset-inline: var(--route-scheme-padding-inline, 9px);
}

.route-scheme > li[data-kind]:not(.route-scheme-last, [data-kind="gap"], [data-next-gap])::before {
  position: absolute;
  inset: 40px auto -8px 26px;
  border-left: 2px dotted color-mix(in srgb, var(--tk-muted) 66%, transparent);
  content: "";
  pointer-events: none;
}

.route-scheme-row {
  position: relative;
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  box-sizing: border-box;
  width: 100%;
  min-height: 58px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: 13px;
  background: transparent;
  color: inherit;
  text-align: left;
}

button.route-scheme-row {
  cursor: pointer;
}

button.route-scheme-row:focus-visible {
  z-index: 1;
  outline: 2px solid var(--tk-focus);
  outline-offset: -2px;
}

button.route-scheme-row:hover {
  background: var(--tk-raised);
}

.route-scheme > li[data-selected="true"] > .route-scheme-row {
  border-color: color-mix(in srgb, var(--tk-accent), var(--tk-line) 53%);
  background: color-mix(in srgb, var(--tk-accent) 11%, var(--tk-surface));
}

.route-scheme-row:has(+ .route-scheme-actions > button) {
  padding-inline-end: calc(var(--tk-target) + 4px);
}

.route-scheme-row:has(+ .route-scheme-actions > button + button) {
  padding-inline-end: calc(2 * var(--tk-target) + 4px);
}

.route-scheme-row:has(+ .route-scheme-actions > button + button + button) {
  padding-inline-end: calc(3 * var(--tk-target) + 4px);
}

.route-scheme-actions {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-end: 2px;
  display: flex;
  transform: translateY(-50%);
  visibility: hidden;
}

.route-scheme-actions > :deep(.tk-ui-button) {
  flex: 0 0 var(--tk-target);
  inline-size: var(--tk-target);
}

.route-scheme-edit {
  min-height: var(--tk-target);
  font-size: 1.15rem;
}

.route-scheme > li:is(:hover, :focus-within, [data-selected="true"]) > .route-scheme-actions {
  visibility: visible;
}

@media (any-pointer: coarse) {
  .route-scheme-edit {
    visibility: visible;
    color: var(--tk-accent);
  }
}

.route-scheme-icon {
  z-index: 1;
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border-radius: 50%;
  background: color-mix(in srgb, var(--tk-canvas) 55%, var(--tk-surface));
  color: var(--tk-accent);
  font-size: 1.05rem;
  line-height: 1;
}

.route-scheme-number {
  box-shadow: inset 0 0 0 1px var(--tk-line);
  font-size: .75rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.route-scheme-gap {
  color: var(--tk-warning);
}

.route-scheme-gap-icon {
  border: 2px dashed color-mix(in srgb, var(--tk-warning) 55%, var(--tk-line));
}

.route-scheme-gap-content {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--tk-space-1) var(--tk-space-2);
  font-size: var(--tk-text-sm);
}

.route-scheme > .route-scheme-first .route-scheme-number,
.route-scheme > li[data-selected="true"] .route-scheme-icon {
  background: var(--tk-accent);
  color: var(--tk-on-accent);
  box-shadow: none;
}

.route-scheme-entry {
  display: grid;
  min-width: 0;
  gap: 3px;
  overflow-wrap: anywhere;
}

.route-scheme-entry > strong {
  font-size: .875rem;
  line-height: 1.35;
}

.route-scheme-entry > span {
  color: var(--tk-muted);
  font-size: .76rem;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
}

.route-scheme-entry b {
  color: var(--tk-ink);
  font-weight: 600;
}

.route-scheme-entry > .route-scheme-warning {
  color: var(--tk-warning);
}

.route-scheme-static .route-scheme-row {
  gap: 7px;
  padding-inline: 3px;
}

.route-scheme-static > li[data-kind]:not(.route-scheme-last)::before {
  left: 19px;
}
</style>
