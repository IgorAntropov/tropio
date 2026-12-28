<script setup lang="ts">
import {
  computed,
  nextTick,
  ref,
  shallowRef,
  useId,
  watch,
} from 'vue';
import type { ImageUpload } from '@fsd/shared/image-file';
import { UiDateRange } from '@fsd/shared/ui/date-range';
import { FerrySchedule } from '@fsd/shared/ui/ferry-schedule';
import {
  hasInvalidText,
  useFormValidation,
} from '@fsd/shared/ui/form';
import {
  UiButton,
  UiDialog,
  UiSelect,
  UiTextField,
} from '@fsd/shared/ui/kit';
import type {
  EditorBuildMode,
  EditorObject,
  EditorPointChange,
  EditorPointPoiState,
  EditorTrackChange,
} from '../types';
import EditorElevation from './EditorElevation.vue';
import EditorIssue from './EditorIssue.vue';
import EditorObjectPhotos from './EditorObjectPhotos.vue';
import {
  coordinateLabel,
  routableTransportModes,
  transportIcons,
  useEditorCopy,
} from './presentation';

const props = defineProps<{
  object: EditorObject;
  subtitle?: string;
  disabled?: boolean;
  canRemove?: boolean;
  canRemoveTrack?: boolean;
  canProposePoi?: boolean;
  canReplacePoi?: boolean;
  canEdit?: boolean;
  canEditTrackAttributes?: boolean;
  meetingPoint?: boolean;
  dayDate?: string | null;
  geometryLocked?: boolean;
  issue?: string | null;
  signInRequired?: boolean;
  photoSource?: { routeId: string; revisionId: string };
  canAddPhoto?: boolean;
  canRetryPhoto?: boolean;
  pointPoiState?: EditorPointPoiState;
}>();

const emit = defineEmits<{
  close: [];
  point: [change: EditorPointChange];
  track: [change: EditorTrackChange];
  remove: [id: string];
  requestTrackRemoval: [id: string];
  upload: [ImageUpload];
  retryPhoto: [];
  openPoi: [];
  proposePoi: [id: string];
  retryPoi: [];
  replacePoi: [id: string];
}>();

const { t } = useEditorCopy();
const name = ref(props.object.type === 'point' ? props.object.point.name ?? '' : props.object.track.name ?? '');
const description = ref(props.object.type === 'point' ? props.object.point.description ?? '' : props.object.track.description ?? '');
const initialPosition = props.object.type === 'point' ? props.object.point.requested_position ?? props.object.point.position : null;
const lat = ref(initialPosition ? String(initialPosition.lat) : '');
const lon = ref(initialPosition ? String(initialPosition.lon) : '');
const showPosition = ref(false);
const coordinateFields = ref<HTMLDivElement>();
const savedSchedule = props.object.type === 'point' ? props.object.point.schedule : undefined;
const savedLocalTime = savedSchedule?.local_time;
const normalizedSavedLocalTime = savedLocalTime?.length === 8 && savedLocalTime.endsWith(':00')
  ? savedLocalTime.slice(0, 5)
  : savedLocalTime;
const showSchedule = ref(Boolean(savedSchedule));
const scheduleFields = ref<HTMLDivElement>();
const scheduleTrigger = ref<HTMLButtonElement>();
const pointForm = ref<HTMLFormElement>();
const scheduleDate = ref(savedSchedule?.local_date ?? '');
const scheduleEnd = ref('');
const localTime = ref(savedSchedule?.local_time ?? '');
const timezone = ref<readonly string[]>(savedSchedule ? [savedSchedule.timezone] : []);
const timezones = computed(() => {
  const supported = Intl.supportedValuesOf('timeZone');
  return [...new Set(['UTC', ...supported, ...(savedSchedule ? [savedSchedule.timezone] : [])])].map(value => ({ value, label: value }));
});
const parsedTime = computed(() => {
  const value = localTime.value.trim();
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value)) {
    return;
  }
  return value.length === 8 && value.endsWith(':00') ? value.slice(0, 5) : value;
});
const confirmingRemoval = ref(false);
const removeTrigger = ref<HTMLButtonElement>();
const cancelRemoval = ref<HTMLButtonElement>();
const removeDescription = useId();
const confirmingTrackDiscard = ref(false);
const trackDiscardDescription = useId();
const transportMode = ref<readonly string[]>(props.object.type === 'track' ? [props.object.track.transport_mode] : []);
const buildMode = ref<readonly string[]>(props.object.type === 'track' ? [props.object.track.build_mode] : []);
const savedTrack = props.object.type === 'track' ? props.object.track : undefined;
const difficulty = ref<readonly string[]>([savedTrack?.difficulty ?? '']);
const surface = ref<readonly string[]>([savedTrack?.surface_override ?? '']);
const lockedPosition = computed(() => props.object.type === 'point' && (props.geometryLocked || !!props.object.point.poi_id));
const photoTarget = computed(() => props.object.type === 'point'
  ? { type: props.object.type, id: props.object.point.point_id }
  : { type: props.object.type, id: props.object.track.track_id });
const transportChoices = routableTransportModes;
const transports = computed(() => transportChoices.map(value => ({
  value,
  label: t(value),
  icon: transportIcons[value],
})));
const buildOptions = computed<{ value: EditorBuildMode; label: string }[]>(() => [
  { value: 'automatic', label: t('automatic') },
  { value: 'straight', label: t('straight') },
]);
const difficultyOptions = computed(() => [
  { value: '', label: t('trackDifficultyMissing') },
  { value: 'easy', label: t('trackDifficultyEasy') },
  { value: 'medium', label: t('trackDifficultyMedium') },
  { value: 'hard', label: t('trackDifficultyHard') },
] as const);
const surfaceOptions = computed(() => [
  { value: '', label: t('trackSurfaceMissing') },
  { value: 'asphalt', label: t('trackSurfaceAsphalt') },
  { value: 'gravel', label: t('trackSurfaceGravel') },
  { value: 'dirt', label: t('trackSurfaceDirt') },
  { value: 'forest', label: t('trackSurfaceForest') },
  { value: 'sand', label: t('trackSurfaceSand') },
  { value: 'rock', label: t('trackSurfaceRock') },
  { value: 'water', label: t('trackSurfaceWater') },
  { value: 'mixed', label: t('trackSurfaceMixed') },
] as const);

function parseCoordinate(raw: string, limit: number) {
  const clean = raw.trim().replace(',', '.');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(clean)) {
    return null;
  }
  const number = Number(clean);
  return Math.abs(number) <= limit ? number : null;
}

const latitude = computed(() => parseCoordinate(lat.value, 90));
const longitude = computed(() => parseCoordinate(lon.value, 180));
const editingPosition = computed(() => props.object.type === 'point' && showPosition.value && !lockedPosition.value);
const selectedTransport = computed(() => transportChoices.find(value => value === transportMode.value[0]));
const selectedBuild = computed(() => buildOptions.value.find(option => option.value === buildMode.value[0])?.value);
const selectedDifficulty = computed(() => difficultyOptions.value.find(option => option.value === difficulty.value[0])?.value || null);
const selectedSurface = computed(() => surfaceOptions.value.find(option => option.value === surface.value[0])?.value || null);
const changedDifficulty = computed(() => selectedDifficulty.value !== (savedTrack?.difficulty ?? null));
const changedSurface = computed(() => selectedSurface.value !== (savedTrack?.surface_override ?? null));
const changedAttributes = computed(() => changedDifficulty.value || changedSurface.value);
const changedGeometrySettings = computed(() => !props.geometryLocked && savedTrack
  && (selectedTransport.value !== savedTrack.transport_mode || selectedBuild.value !== savedTrack.build_mode));
const attributesDisabled = computed(() => props.disabled || !props.canEdit || !props.canEditTrackAttributes || changedGeometrySettings.value);
const { valid, errors, touch } = useFormValidation({
  name: () => {
    if (hasInvalidText(name.value)) {
      return t('invalidText');
    }
    if ([...name.value.trim()].length > 120) {
      return t('nameTooLong');
    }
  },
  description: () => {
    if (hasInvalidText(description.value)) {
      return t('invalidText');
    }
    if ([...description.value.trim()].length > 4000) {
      return t('descriptionTooLong');
    }
  },
  latitude: () => editingPosition.value && latitude.value === null ? t('invalidLatitude') : undefined,
  longitude: () => editingPosition.value && longitude.value === null ? t('invalidLongitude') : undefined,
});
const trackTextFields = ['name', 'description'] as const;
const trackSaveActions = ref<HTMLDivElement>();
const trackActionsHeight = ref(0);
const offscreenTrackFields = shallowRef<ReadonlySet<typeof trackTextFields[number]>>(new Set());

watch(trackSaveActions, (actions, _, cleanup) => {
  if (!actions || props.object.type !== 'track') {
    return;
  }
  const observer = new ResizeObserver(() => {
    trackActionsHeight.value = getComputedStyle(actions).position === 'sticky' ? actions.offsetHeight : 0;
  });
  observer.observe(actions, { box: 'border-box' });
  cleanup(() => observer.disconnect());
}, { flush: 'post' });

watch([pointForm, trackActionsHeight, () => Boolean(errors.value.name), () => Boolean(errors.value.description)], ([form, actionsHeight], _, cleanup) => {
  const dialog = form?.closest('dialog');
  if (!form || !dialog || !actionsHeight) {
    offscreenTrackFields.value = new Set();
    return;
  }
  const targets = new Map(trackTextFields.flatMap((field) => {
    const message = form.querySelector(`.editor-object-field-${field} .tk-field-error`);
    return message ? [[message, field] as const] : [];
  }));
  offscreenTrackFields.value = new Set([...targets.values()].filter(field => offscreenTrackFields.value.has(field)));
  if (!targets.size) {
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    const offscreen = new Set(offscreenTrackFields.value);
    for (const entry of entries) {
      const field = targets.get(entry.target);
      if (field && entry.isIntersecting) {
        offscreen.delete(field);
      }
      else if (field) {
        offscreen.add(field);
      }
    }
    offscreenTrackFields.value = offscreen;
  }, { root: dialog, rootMargin: `0px 0px -${actionsHeight}px 0px` });
  targets.forEach((_, message) => observer.observe(message));
  cleanup(() => {
    observer.disconnect();
    observer.takeRecords();
  });
}, { flush: 'post' });

const trackSaveErrors = computed(() => trackTextFields.flatMap((field) => {
  const error = errors.value[field];
  if (!error || !offscreenTrackFields.value.has(field)) {
    return [];
  }
  const message = error === t('invalidText')
    ? t(field === 'name' ? 'trackNameInvalid' : 'trackDescriptionInvalid')
    : t(field === 'name' ? 'trackNameLimit' : 'trackDescriptionLimit');
  return [{ field, message }];
}));

function focusTrackError(field: typeof trackTextFields[number]) {
  const group = pointForm.value?.querySelector(`.editor-object-field-${field}`);
  group?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true });
  group?.scrollIntoView({ block: 'center', behavior: 'instant' });
}

const { valid: scheduleValid, errors: scheduleErrors, touch: touchSchedule, reset: resetSchedule } = useFormValidation({
  localTime: () => showSchedule.value && !parsedTime.value ? t('invalidTime') : undefined,
  timezone: () => showSchedule.value && !timezone.value[0] ? t('timezoneRequired') : undefined,
});
const canSubmit = computed(() => props.canEdit && !props.disabled && valid.value && scheduleValid.value
  && !props.canRetryPhoto && !confirmingRemoval.value
  && (props.object.type === 'point' || props.geometryLocked || (!!selectedTransport.value && !!selectedBuild.value)));
const hasUnsavedTrackFields = computed(() => !!savedTrack
  && (name.value.trim() !== (savedTrack.name?.trim() ?? '')
    || description.value.trim() !== (savedTrack.description?.trim() ?? '')
    || changedGeometrySettings.value
    || changedAttributes.value));
const canSave = computed(() => canSubmit.value && (props.object.type === 'point' || hasUnsavedTrackFields.value));
const hasUnsavedPointFields = computed(() => props.object.type === 'point'
  && (name.value.trim() !== (props.object.point.name?.trim() ?? '')
    || description.value.trim() !== (props.object.point.description?.trim() ?? '')
    || (editingPosition.value && (latitude.value !== initialPosition?.lat || longitude.value !== initialPosition?.lon))
    || showSchedule.value !== Boolean(savedSchedule)
    || (showSchedule.value && ((scheduleDate.value || null) !== (savedSchedule?.local_date ?? null)
      || parsedTime.value !== normalizedSavedLocalTime
      || timezone.value[0] !== savedSchedule?.timezone))));

async function editPosition() {
  showPosition.value = true;
  await nextTick();
  coordinateFields.value?.querySelector('input')?.focus();
}

async function editSchedule() {
  showSchedule.value = true;
  await nextTick();
  scheduleFields.value?.querySelector('input')?.focus();
}

async function removeSchedule() {
  showSchedule.value = false;
  scheduleDate.value = '';
  timezone.value = [];
  localTime.value = '';
  resetSchedule();
  await nextTick();
  (scheduleTrigger.value ?? pointForm.value?.querySelector('input'))?.focus();
}

function touchTimezone(event: FocusEvent) {
  const { currentTarget, relatedTarget } = event;
  if (currentTarget instanceof HTMLElement && (!(relatedTarget instanceof Node) || !currentTarget.contains(relatedTarget))) {
    touchSchedule('timezone');
  }
}

async function requestRemoval() {
  if (props.disabled || !props.canEdit || !props.canRemove) {
    return;
  }
  confirmingRemoval.value = true;
  await nextTick();
  cancelRemoval.value?.focus();
}

async function dismiss() {
  if (confirmingRemoval.value) {
    confirmingRemoval.value = false;
    await nextTick();
    removeTrigger.value?.focus();
    return;
  }
  if (props.canEdit && hasUnsavedTrackFields.value) {
    confirmingTrackDiscard.value = true;
    return;
  }
  emit('close');
}

function confirmRemoval() {
  if (props.object.type !== 'point' || !confirmingRemoval.value || props.disabled || !props.canEdit || !props.canRemove) {
    return;
  }
  confirmingRemoval.value = false;
  emit('remove', props.object.point.point_id);
}

function submit(rebuildPreservedGeometry = false) {
  if (!(rebuildPreservedGeometry ? canSubmit.value : canSave.value)) {
    return;
  }
  if (props.object.type === 'point') {
    const point = props.object.point;
    let position = point.position;
    if (editingPosition.value) {
      if (latitude.value === null || longitude.value === null) {
        return;
      }
      if (latitude.value !== initialPosition?.lat || longitude.value !== initialPosition?.lon) {
        position = { lat: latitude.value, lon: longitude.value };
      }
    }
    const schedule = showSchedule.value && parsedTime.value && timezone.value[0]
      ? { local_date: scheduleDate.value || null, local_time: parsedTime.value, timezone: timezone.value[0] }
      : null;
    emit('point', {
      id: point.point_id,
      position,
      name: name.value.trim(),
      description: description.value.trim(),
      ...(schedule || savedSchedule ? { schedule } : {}),
    });
  }
  else {
    const { track } = props.object;
    const transport = props.geometryLocked ? track.transport_mode : selectedTransport.value;
    const build = props.geometryLocked ? track.build_mode : selectedBuild.value;
    if (transport && build && !(rebuildPreservedGeometry && changedAttributes.value)) {
      emit('track', {
        id: track.track_id,
        name: name.value.trim(),
        description: description.value.trim(),
        transport_mode: transport,
        build_mode: build,
        ...(changedDifficulty.value ? { difficulty: selectedDifficulty.value } : {}),
        ...(changedSurface.value ? { surface_override: selectedSurface.value } : {}),
        ...(rebuildPreservedGeometry && !props.geometryLocked ? { rebuildPreservedGeometry } : {}),
      });
    }
  }
}
</script>

<template>
  <UiDialog
    :aria-describedby="confirmingRemoval ? removeDescription : undefined"
    class="editor-dialog"
    :class="{ 'editor-track-dialog': object.type === 'track' }"
    :layout="confirmingRemoval ? 'confirmation' : 'content'"
    :model-value="true"
    :style="trackActionsHeight ? { '--editor-track-actions-height': `${trackActionsHeight}px` } : undefined"
    :subtitle="subtitle"
    :title="t(confirmingRemoval ? 'removeConfirm' : object.type === 'point' ? 'editPoint' : 'editTrack')"
    @update:model-value="!$event && dismiss()"
  >
    <form
      v-show="!confirmingRemoval"
      ref="pointForm"
      class="editor-form"
      novalidate
      @submit.prevent="submit()"
    >
      <EditorIssue
        v-if="issue"
        compact
        :issue="issue"
        :sign-in-required="signInRequired"
      />
      <UiTextField
        v-model="name"
        class="editor-object-field-name"
        :disabled="disabled || !canEdit"
        :error="errors.name"
        :label="t('rename')"
        :maxlength="240"
        @blur="touch('name')"
      />
      <UiTextField
        v-model="description"
        class="editor-object-field-description"
        :disabled="disabled || !canEdit"
        :error="errors.description"
        :label="t('description')"
        :max-rows="object.type === 'track' ? 4 : undefined"
        :maxlength="8000"
        :rows="object.type === 'track' ? 2 : 4"
        @blur="touch('description')"
      />
      <template v-if="object.type === 'point'">
        <div v-if="!showPosition" class="editor-object-position">
          <span class="editor-object-position-label">{{ t('position') }}</span>
          <button
            v-if="!lockedPosition && canEdit"
            :aria-label="`${t('editPosition')}: ${coordinateLabel(object.point.position)}`"
            class="editor-object-position-value editor-object-position-edit"
            :disabled="disabled"
            :title="t('editPosition')"
            type="button"
            @click="editPosition"
          >{{ coordinateLabel(object.point.position) }}</button>
          <span v-else class="editor-object-position-value">{{ coordinateLabel(object.point.position) }}</span>
        </div>
        <p v-if="geometryLocked" class="editor-support">{{ t('ferryGeometryLocked') }}</p>
        <p v-else-if="lockedPosition" class="editor-support">{{ t('linkedPoi') }}</p>
        <div v-else-if="showPosition" ref="coordinateFields" class="editor-coordinate-fields">
          <UiTextField
            v-model="lat"
            :disabled="disabled || !canEdit"
            :error="errors.latitude"
            :label="t('latitude')"
            required
            @blur="touch('latitude')"
          />
          <UiTextField
            v-model="lon"
            :disabled="disabled || !canEdit"
            :error="errors.longitude"
            :label="t('longitude')"
            required
            @blur="touch('longitude')"
          />
        </div>
        <div v-if="object.point.poi_id && (pointPoiState || canReplacePoi)" class="editor-linked-poi">
          <p v-if="pointPoiState === 'checking'" class="editor-support" role="status">Проверяем доступ к месту…</p>
          <p v-else-if="pointPoiState === 'unavailable'" class="editor-support" role="status">Место недоступно.</p>
          <template v-else-if="pointPoiState === 'error'">
            <p class="editor-support" role="status">Не удалось проверить доступ к месту.</p>
            <UiButton :disabled="disabled" variant="secondary" @click="emit('retryPoi')">Повторить проверку</UiButton>
          </template>
          <UiButton
            v-if="pointPoiState === 'ready' || pointPoiState === 'opening'"
            :disabled="disabled || hasUnsavedPointFields || canRetryPhoto"
            :loading="pointPoiState === 'opening'"
            variant="secondary"
            @click="emit('openPoi')"
          >Открыть карточку места</UiButton>
          <UiButton
            v-if="canReplacePoi && (!pointPoiState || pointPoiState === 'ready')"
            :disabled="disabled || hasUnsavedPointFields || canRetryPhoto"
            variant="secondary"
            @click="emit('replacePoi', object.point.poi_id)"
          >Заменить в этой поездке</UiButton>
          <p v-if="pointPoiState === 'ready' && hasUnsavedPointFields" class="editor-support">Сначала сохрани правки остановки.</p>
        </div>
        <div v-else-if="canProposePoi && !object.point.poi_id" class="editor-linked-poi">
          <UiButton
            :disabled="disabled || hasUnsavedPointFields || canRetryPhoto"
            variant="secondary"
            @click="emit('proposePoi', object.point.point_id)"
          >Предложить место к публикации</UiButton>
          <p v-if="hasUnsavedPointFields" class="editor-support">Сначала сохрани правки остановки.</p>
        </div>
        <div v-if="(meetingPoint && canEdit) || showSchedule" class="editor-meeting">
          <div class="editor-meeting-heading">
            <h3>{{ t(meetingPoint ? 'meetingSchedule' : 'pointSchedule') }}</h3>
            <button
              v-if="!showSchedule && meetingPoint && canEdit"
              ref="scheduleTrigger"
              class="tk-button tk-button-text"
              :disabled="disabled"
              type="button"
              @click="editSchedule"
            >{{ t('addMeetingTime') }}</button>
          </div>
          <div v-if="showSchedule" ref="scheduleFields" class="editor-meeting-fields">
            <UiDateRange
              v-model:end="scheduleEnd"
              v-model:start="scheduleDate"
              :disabled="disabled || !canEdit"
              :initial-date="meetingPoint ? dayDate : undefined"
              :label="t('scheduleDate')"
              :placeholder="t(meetingPoint && dayDate ? 'scheduleDayDate' : 'scheduleNoDate')"
              single
            />
            <UiTextField
              v-model="localTime"
              autocomplete="off"
              :disabled="disabled || !canEdit"
              :error="scheduleErrors.localTime"
              :label="t(meetingPoint ? 'meetingLocalTime' : 'pointLocalTime')"
              :maxlength="8"
              placeholder="09:00"
              required
              @blur="touchSchedule('localTime')"
            />
            <UiSelect
              v-model="timezone"
              :disabled="disabled || !canEdit"
              :error="scheduleErrors.timezone"
              :label="t(meetingPoint ? 'meetingTimezone' : 'pointTimezone')"
              :options="timezones"
              :placeholder="t('selectTimezone')"
              searchable
              @focusout="touchTimezone"
            />
            <p v-if="meetingPoint && !dayDate && !scheduleDate && canEdit" class="editor-support">{{ t('scheduleDateMissing') }}</p>
            <button
              v-if="canEdit"
              class="tk-button tk-button-text editor-meeting-remove"
              :disabled="disabled"
              type="button"
              @click="removeSchedule"
            >{{ t(meetingPoint ? 'removeMeetingTime' : 'removePointTime') }}</button>
          </div>
        </div>
      </template>
      <template v-else>
        <FerrySchedule v-if="object.track.ferry" :day-date="dayDate" :schedule="object.track.ferry" />
        <div v-if="!geometryLocked" class="editor-coordinate-fields editor-track-geometry-fields">
          <UiSelect
            v-model="transportMode"
            :disabled="disabled || !canEdit || changedAttributes"
            :label="t('transport')"
            :options="transports"
          />
          <UiSelect
            v-model="buildMode"
            :disabled="disabled || !canEdit || changedAttributes"
            :label="t('segmentMode')"
            :options="buildOptions"
          />
        </div>
        <p v-else class="editor-support">{{ t('ferryGeometryLocked') }}</p>
        <p v-if="canEdit && canEditTrackAttributes && changedAttributes && !geometryLocked && !changedGeometrySettings" class="editor-support">
          {{ t('trackGeometryAfterAttributes') }}
        </p>
        <div v-if="object.track.geometry_preserved && canEdit && !geometryLocked" class="editor-preserved-geometry">
          <p class="editor-support">{{ t('rebuildPreservedHelp') }}</p>
          <UiButton :disabled="!canSubmit || changedAttributes" @click="submit(true)">{{ t('rebuildPreserved') }}</UiButton>
        </div>
        <div class="editor-coordinate-fields">
          <div class="editor-track-attribute">
            <UiSelect
              v-model="difficulty"
              :disabled="attributesDisabled"
              :label="t('trackDifficulty')"
              :options="difficultyOptions"
            />
          </div>
          <div class="editor-track-attribute">
            <UiSelect
              v-model="surface"
              :disabled="attributesDisabled"
              :label="t('trackSurface')"
              :options="surfaceOptions"
            />
            <p v-if="selectedSurface" class="editor-support">{{ t('trackSurfaceManual') }}</p>
          </div>
          <p class="editor-support editor-track-difficulty-help">{{ t('trackDifficultyHelp') }}</p>
        </div>
        <p v-if="canEdit && !canEditTrackAttributes" class="editor-support">{{ t('trackAttributesPending') }}</p>
        <p v-else-if="canEdit && changedGeometrySettings" class="editor-support">{{ t('trackAttributesAfterGeometry') }}</p>
        <EditorElevation
          :distance-axis-label="t('elevationDistanceAxisLabel')"
          :profile="object.track.status === 'ready' ? object.track.elevation_profile : undefined"
        />
      </template>

      <EditorObjectPhotos
        v-if="!confirmingRemoval"
        :can-edit="canEdit"
        :can-retry-upload="canRetryPhoto"
        :can-upload="canAddPhoto"
        :disabled="disabled"
        :revision-id="photoSource?.revisionId"
        :route-id="photoSource?.routeId"
        :target="photoTarget"
        @retry-upload="emit('retryPhoto')"
        @upload="emit('upload', $event)"
      />
      <div class="editor-form-footer">
        <button
          v-if="object.type === 'point' && canEdit && canRemove"
          ref="removeTrigger"
          class="tk-button editor-danger editor-object-remove"
          :disabled="disabled"
          type="button"
          @click="requestRemoval"
        >{{ t('remove') }}</button>
        <UiButton
          v-else-if="object.type === 'track' && canEdit && canRemoveTrack"
          class="editor-object-remove"
          :disabled="disabled"
          variant="ghost"
          @click="emit('requestTrackRemoval', object.track.track_id)"
        >{{ t('removeTrack') }}</UiButton>
        <div ref="trackSaveActions" class="editor-object-save-actions">
          <div v-if="canEdit && trackSaveErrors.length" class="editor-track-save-errors">
            <UiButton
              v-for="{ field, message } in trackSaveErrors"
              :key="field"
              class="editor-track-save-error"
              :disabled="disabled"
              variant="ghost"
              @click="focusTrackError(field)"
            >
              <span>{{ message }}</span>
            </UiButton>
          </div>
          <button class="tk-button" type="button" @click="dismiss">{{ t(canEdit ? 'cancel' : 'close') }}</button>
          <button
            v-if="canEdit"
            class="tk-button tk-button-primary"
            :disabled="!canSave"
            type="submit"
          >{{ t('save') }}</button>
        </div>
      </div>
    </form>
    <div v-if="confirmingRemoval" class="editor-form">
      <p :id="removeDescription" class="editor-support">{{ t('removePointImpact') }}</p>
      <div class="editor-form-footer">
        <button
          ref="cancelRemoval"
          class="tk-button"
          type="button"
          @click="dismiss"
        >{{ t('cancel') }}</button>
        <button
          class="tk-button editor-object-confirm-remove"
          :disabled="disabled || !canEdit || !canRemove"
          type="button"
          @click="confirmRemoval"
        >
          {{ t('remove') }}
        </button>
      </div>
    </div>
  </UiDialog>
  <UiDialog
    v-if="object.type === 'track' && canEdit"
    v-model="confirmingTrackDiscard"
    :aria-describedby="trackDiscardDescription"
    layout="confirmation"
    :title="t('trackDiscardTitle')"
  >
    <div class="editor-track-discard-body">
      <p :id="trackDiscardDescription" class="editor-support">{{ t('trackDiscardImpact') }}</p>
      <div class="editor-track-discard-actions">
        <UiButton autofocus variant="primary" @click="confirmingTrackDiscard = false">
          {{ t('trackContinueEditing') }}
        </UiButton>
        <UiButton variant="danger" @click="emit('close')">
          {{ t('trackDiscardConfirm') }}
        </UiButton>
      </div>
    </div>
  </UiDialog>
</template>

<style scoped>
.editor-track-discard-body {
  display: grid;
  gap: var(--tk-space-4);
}

.editor-track-discard-actions {
  display: grid;
  gap: var(--tk-space-2);
}

.editor-track-dialog :deep(.tk-dialog-header > .tk-icon-button) {
  align-self: flex-start;
  block-size: var(--tk-target);
}

.editor-linked-poi {
  display: grid;
  justify-items: start;
  gap: var(--tk-space-2);
}

.editor-linked-poi p {
  margin: 0;
}

.editor-preserved-geometry {
  display: grid;
  justify-items: start;
  gap: var(--tk-space-2);
}

.editor-track-attribute {
  display: grid;
  min-inline-size: 0;
  align-content: start;
  gap: var(--tk-space-1);
}

.editor-track-difficulty-help {
  grid-column: 1 / -1;
}

.editor-object-position {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  align-items: center;
  gap: var(--tk-space-2);
  font-size: var(--tk-text-sm);
  font-weight: 600;
}

.editor-object-position-value {
  min-inline-size: 0;
  justify-self: end;
  color: var(--tk-accent);
  overflow-wrap: anywhere;
  text-align: end;
  font-variant-numeric: tabular-nums;
}

.editor-object-position-edit {
  min-block-size: var(--tk-target);
  max-inline-size: 100%;
  padding: 0;
  border: 0;
  border-radius: var(--tk-radius);
  background: transparent;
  font: inherit;
  cursor: pointer;
}

.editor-object-position-edit:hover:not(:disabled) {
  text-decoration: underline;
  text-underline-offset: .16em;
}

.editor-object-position-edit:focus-visible {
  outline: 2px solid var(--tk-focus);
  outline-offset: 2px;
}

.editor-object-position-edit:disabled {
  opacity: .55;
  cursor: not-allowed;
}

.editor-meeting {
  display: grid;
  gap: var(--tk-space-2);
  padding-block: var(--tk-space-2);
  border-block: 1px solid var(--tk-line);
}

.editor-meeting-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--tk-space-2);
}

.editor-meeting-heading h3 {
  margin: 0;
  font-size: var(--tk-text-base);
}

.editor-meeting-fields {
  display: grid;
  gap: var(--tk-space-3);
}

.editor-meeting-remove {
  justify-self: start;
}

.editor-object-remove {
  margin-inline-end: auto;
}

.editor-object-remove[data-variant="ghost"] {
  inline-size: auto;
  color: var(--tk-danger);
}

.editor-object-save-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--tk-space-2);
  margin-inline-start: auto;
}

.editor-track-save-errors {
  display: none;
}

.editor-object-confirm-remove, .editor-object-confirm-remove:hover:not(:disabled) {
  border-color: transparent;
  background: var(--tk-danger);
  color: var(--tk-surface);
}

.editor-object-confirm-remove:hover:not(:disabled) {
  filter: brightness(.93);
}

@media (width < 500px) {
  .editor-track-geometry-fields {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 767px) {
  .editor-track-dialog {
    --editor-track-actions-bottom-padding: max(var(--tk-space-3), env(safe-area-inset-bottom, 0px));
    scroll-padding-block-end: var(--editor-track-actions-height, calc(var(--tk-target) + var(--tk-space-3) + var(--editor-track-actions-bottom-padding) + 1px));
  }

  .editor-track-dialog :deep(.tk-dialog-inner) {
    padding-block-end: 0;
  }

  .editor-track-dialog .editor-form {
    display: flex;
    flex-direction: column;
  }

  .editor-track-dialog .editor-form-footer {
    display: contents;
  }

  .editor-track-dialog .editor-object-save-actions {
    position: sticky;
    z-index: 2;
    inset-block-end: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    margin-inline: calc(-1 * var(--tk-space-4));
    padding-block: var(--tk-space-3) var(--editor-track-actions-bottom-padding);
    padding-inline: var(--tk-space-4);
    border-block-start: 1px solid var(--tk-line);
    background: var(--tk-surface);
  }

  .editor-track-save-errors {
    display: grid;
    grid-column: 1 / -1;
    margin-block: calc(-1 * var(--tk-space-2)) calc(-1 * var(--tk-space-1));
  }

  .editor-track-dialog .editor-object-field-description {
    scroll-margin-block-start: var(--tk-space-6);
  }

  .editor-track-save-error[data-variant="ghost"] {
    justify-content: flex-start;
    padding-inline: 0;
    color: var(--tk-danger);
    font-size: var(--tk-text-sm);
    font-weight: normal;
    text-align: start;
  }

  .editor-track-save-error span {
    text-decoration: underline dotted;
    text-underline-offset: .2em;
  }
}
</style>
