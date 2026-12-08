<script setup lang="ts">
import {
  computed,
  ref,
  watch,
} from 'vue';
import { UiIcon } from '@fsd/shared/ui/icon';
import { UiButton } from '@fsd/shared/ui/kit';
import { RouteScheme } from '@fsd/shared/ui/route-scheme';
import type { SchemeScrollPosition } from '@fsd/shared/ui/route-scheme';
import type {
  EditorDraft,
  EditorSelection,
} from '../types';
import { useEditorCopy } from './presentation';

const props = defineProps<{
  draft: EditorDraft;
  selection?: EditorSelection | null;
  interactive?: boolean;
  readOnly?: boolean;
  canMove?: boolean;
  canSplit?: boolean;
  canMerge?: boolean;
  restoringScroll?: boolean;
  view?: string;
}>();
const emit = defineEmits<{
  select: [selection: EditorSelection, openDetails: boolean, invoker: EventTarget | null];
  move: [id: string];
  split: [id: string];
  merge: [id: string];
}>();
const { t } = useEditorCopy();
const scheme = ref<InstanceType<typeof RouteScheme>>();
const points = computed(() => props.draft.points.map((point, index) => ({
  id: point.point_id,
  label: point.name || t('point', { number: index + 1 }),
  position: point.position,
})));
const movablePointIds = computed(() => new Set(props.draft.points.filter(point => !point.poi_id).map(point => point.point_id)));
const mergePointIds = computed(() => new Set(props.draft.points.slice(1, -1).map(point => point.point_id)));
const tracks = computed(() => props.draft.tracks.map((track, index) => ({
  id: track.track_id,
  label: track.name || (track.transport_mode === 'ferry' ? t('ferry') : t('track', { number: index + 1 })),
  transportMode: track.transport_mode,
  warning: track.status === 'needs_rebuild',
  distance: track.status === 'needs_rebuild' ? undefined : track.distance_m,
  detail: track.status === 'needs_rebuild'
    ? t('needsRebuild')
    : t(track.geometry_preserved && track.build_mode !== 'verified' ? 'savedGeometry' : track.build_mode === 'automatic' ? 'automaticShort' : track.build_mode),
})));
const editLabel = (name: string) => t('editTimeline', { name });
watch([() => props.selection, () => props.view], ([selection]) => {
  if (selection && props.interactive && !props.restoringScroll) {
    scheme.value?.scrollToSelection();
  }
}, { flush: 'post' });

defineExpose({
  captureScroll: (host: HTMLElement) => scheme.value?.captureScroll(host),
  restoreScroll: (host: HTMLElement, position: SchemeScrollPosition, signal: AbortSignal) =>
    scheme.value?.restoreScroll(host, position, signal),
});
</script>

<template>
  <RouteScheme
    ref="scheme"
    :auto-reveal-selection="false"
    :edit-label="readOnly ? undefined : editLabel"
    :interactive="interactive"
    :label="t('scheme')"
    :points="points"
    :selection="selection"
    :tracks="tracks"
    @edit="(target, invoker) => emit('select', target, true, invoker)"
    @select="(target, invoker) => emit('select', target, false, invoker)"
  >
    <template v-if="canMove || canSplit || canMerge" #row-action="{ label, target, warning }">
      <UiButton
        v-if="canMove && target.type === 'point' && movablePointIds.has(target.id)"
        :aria-label="t('moveTimeline', { name: label })"
        :data-move-point-id="target.id"
        icon-only
        :title="t('move')"
        variant="ghost"
        @click="emit('move', target.id)"
      >
        <UiIcon name="mapPin" />
      </UiButton>
      <UiButton
        v-else-if="canSplit && target.type === 'track' && !warning"
        :aria-label="t('splitTimeline', { name: label })"
        icon-only
        :title="t('split')"
        variant="ghost"
        @click="emit('split', target.id)"
      >
        <UiIcon name="scissors" />
      </UiButton>
      <UiButton
        v-if="canMerge && target.type === 'point' && mergePointIds.has(target.id)"
        :aria-label="t('mergeTimeline', { name: label })"
        :data-merge-point-id="target.id"
        icon-only
        :title="t('mergeTracks')"
        variant="ghost"
        @click="emit('merge', target.id)"
      >
        <UiIcon name="routeCombined" />
      </UiButton>
    </template>
  </RouteScheme>
</template>
