<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useTemplateRef,
  watch,
} from 'vue';
import { browserSession } from '@fsd/shared/api';
import type { AiTripSuggestedPlace } from '@fsd/shared/api';
import { RouteMap } from '@fsd/shared/map';
import type {
  MapFocus,
  MapPoi,
  MapPoint,
  MapSelection,
  MapTrack,
} from '@fsd/shared/map';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiDialog,
  UiScrollArea,
  UiSegmented,
  UiSkeleton,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';
import '@fsd/shared/ui/kit/kit.css';
import {
  plannerCities,
  plannerPromptLimit,
} from '../model/planner-prompt';
import type { PlannerCity } from '../model/planner-prompt';
import { useAiTripPlanner } from '../model/use-ai-trip-planner';
import type { PlannedDraft } from '../model/use-ai-trip-planner';
import PlannerMessage from './PlannerMessage.vue';
import TrulyaAvatar from './TrulyaAvatar.vue';

const props = defineProps<{ openDraft: (result: PlannedDraft) => Promise<void> }>();
const open = defineModel<boolean>({ required: true });
const { t, locale } = useI18n({
  useScope: 'local',
  messages: {
    ru: {
      plannerName: 'Труля',
      traveler: 'Путешественник',
      welcome: 'Напиши, куда хочешь поехать и что посмотреть. Составлю пеший маршрут на три дня.',
      cityPicker: 'Город маршрута',
      destinations: {
        Томск: 'Томску',
        Казань: 'Казани',
        Стамбул: 'Стамбулу',
      },
      clarify: 'Могу построить три пеших дня в Томске, Казани и Стамбуле. Укажи город и свои пожелания к прогулкам.',
      input: 'Сообщение',
      inputRequired: 'Напиши сообщение.',
      inputTooLong: 'Сообщение должно быть не длиннее {limit} символов.',
      send: 'Отправить',
      transcript: 'Текущий диалог',
      tripPlan: 'Три пеших дня по {city}',
      programReady: 'План трёх дней готов. Можно посмотреть маршруты и сохранить черновик.',
      estimate: 'Время указано для ходьбы между остановками.',
      source: 'Источник в OpenStreetMap',
      suggestions: 'Места рядом',
      emptySuggestions: 'Рядом с маршрутом пока нет подходящих мест.',
      category: { cafe: 'Кафе', coffee_shop: 'Кофейня', hotel: 'Отель' },
      addPlace: 'Добавить {name}',
      showPlace: 'Показать на карте {name}',
      recalculated: 'Маршрут дня {day} обновлён.',
      day: 'День {day}',
      dayMap: 'День {day} на карте',
      mapPoint: 'День {day}. Остановка {order}. {name}',
      onMap: 'На карте',
      duration: '{minutes} мин',
      durationHours: '{hours} ч {minutes} мин',
      map: 'Карта',
      unavailableMap: 'Карта недоступна. Остановки и время ходьбы указаны в плане.',
      mapEmpty: 'Здесь появятся маршруты.',
      plan: 'План',
      viewPicker: 'План или карта',
      dayPicker: 'День на карте',
      allDays: 'Все дни',
      mapRegion: 'Карта маршрутов по {city}',
      loading: 'Подбираем места и рассчитываем маршруты',
      recalculating: 'Пересчитываем день с новым местом',
      saving: 'Сохраняем черновик',
      opening: 'Открываем редактор',
      stop: 'Отменить расчёт',
      startOver: 'Новый диалог',
      retry: 'Повторить расчёт',
      refresh: 'Обновить маршрут',
      save: 'Сохранить в черновик',
      openDraft: 'Открыть редактор',
      feedback: {
        cancelled: 'Расчёт отменён.',
        recalculateCancelled: 'Пересчёт отменён.',
        recalculateFailed: 'Не удалось добавить место. Можно попробовать ещё раз.',
        recalculateRateLimited: 'Попробуй добавить место через несколько секунд.',
        expired: 'Этот вариант устарел. Обнови маршрут перед сохранением.',
        session: 'Сессия изменилась. Войди в аккаунт и открой ассистента снова.',
        previewUnavailable: 'Сейчас ассистент недоступен.',
        previewFailed: 'Не удалось рассчитать маршрут. Попробуй ещё раз.',
        routeUnavailable: 'Не удалось построить все три пеших дня. Попробуй изменить интересы.',
        rateLimited: 'Расчёт пока недоступен. Попробуй через несколько секунд.',
        saveFailed: 'Не удалось подтвердить сохранение. Можно повторить с тем же планом.',
        editorFailed: 'Черновик сохранён. Попробуй ещё раз открыть редактор.',
      },
    },
  },
});

const {
  prompt, messages, city, intent, preview, recalculatedDay, operation, feedback, touched, sessionBlocked, confirmation,
  canSend, canSave, canAdd, canChooseCity, chooseCity, build, addPlace, send, save, cancel, reset,
} = useAiTripPlanner(() => open.value, props.openDraft);
const { public: { routeMapStyle } } = useRuntimeConfig();
const workspaceMember = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const member = computed(() => browserSession?.profile.value ?? workspaceMember.value);

const centers = {
  Томск: { lon: 84.9745, lat: 56.4894 },
  Казань: { lon: 49.1099, lat: 55.7909 },
  Стамбул: { lon: 28.9784, lat: 41.0082 },
} satisfies Record<PlannerCity, { lon: number; lat: number }>;
const activeCity = computed(() => preview.value?.city ?? city.value);
const mapCenter = computed(() => centers[activeCity.value]);
const cityOptions = plannerCities.map(value => ({ value, label: value }));
const showSuggestions = computed(() => activeCity.value !== 'Томск' || Boolean(intent.value?.placeTypes.length));
const narrower = ref(false);
const view = ref('plan');
const selectedDay = ref('all');
const mapSelection = ref<MapSelection>();
const mapFocus = ref<MapFocus>();
const mapPanel = useTemplateRef<HTMLElement>('mapPanel');
const scroll = useTemplateRef('scroll');
const program = useTemplateRef('program');
const composer = useTemplateRef<HTMLFormElement>('composer');
let narrowScreen: MediaQueryList | undefined;

const viewOptions = computed(() => [
  { value: 'plan', label: t('plan') },
  { value: 'map', label: t('map') },
]);
const dayOptions = computed(() => [
  { value: 'all', label: t('allDays') },
  ...(preview.value?.days ?? []).map(({ day }) => ({ value: String(day), label: t('day', { day }) })),
]);
const shownDays = computed(() => (preview.value?.days ?? []).filter(({ day }) => selectedDay.value === 'all' || selectedDay.value === String(day)));
const points = computed<MapPoint[]>(() => shownDays.value.flatMap(({ day, stops }) => stops.map((stop, index) => ({
  id: stop.id,
  position: stop.position,
  number: index + 1,
  label: t('mapPoint', { day, order: index + 1, name: stop.name }),
  routeGroup: day,
}))));
const tracks = computed<MapTrack[]>(() => shownDays.value.map(({ day, geometry }) => ({
  id: String(day),
  coordinates: geometry,
  routeGroup: day,
  transportMode: 'foot',
  interactive: false,
})));
const pois = computed<MapPoi[]>(() => selectedDay.value === 'all'
  ? []
  : shownDays.value.flatMap(({ suggestions }) =>
      (suggestions ?? []).map(({ id, position, name }) => ({ id, position, label: name }))));
const routeKey = computed(() => [preview.value?.version_id, selectedDay.value].join(':'));
const calculating = computed(() => operation.value === 'preview' || operation.value === 'recalculate');
const status = computed(() => {
  if (operation.value === 'preview') {
    return t('loading');
  }
  if (operation.value === 'save') {
    return t(confirmation.value ? 'opening' : 'saving');
  }
  if (operation.value === 'recalculate') {
    return t('recalculating');
  }
  return feedback.value ? t('feedback.' + feedback.value) : '';
});
const statusTone = computed(() => operation.value
  ? 'pending'
  : feedback.value === 'cancelled' || feedback.value === 'recalculateCancelled' ? 'muted' : 'warning');
const promptError = computed(() => {
  if (!touched.value) {
    return undefined;
  }
  if (!prompt.value.trim()) {
    return t('inputRequired');
  }
  return prompt.value.length > plannerPromptLimit ? t('inputTooLong', { limit: plannerPromptLimit }) : undefined;
});
const canRetryPreview = computed(() => feedback.value && ['cancelled', 'expired', 'previewFailed', 'previewUnavailable', 'routeUnavailable', 'rateLimited'].includes(feedback.value));

function trackNarrowScreen() {
  narrower.value = narrowScreen?.matches ?? false;
}

onMounted(() => {
  narrowScreen = window.matchMedia('(max-width: 639px)');
  trackNarrowScreen();
  narrowScreen.addEventListener('change', trackNarrowScreen);
});

onBeforeUnmount(() => narrowScreen?.removeEventListener('change', trackNarrowScreen));

watch(preview, (result, previous) => {
  if (!result || !previous) {
    selectedDay.value = 'all';
  }
  mapSelection.value = undefined;
  mapFocus.value = undefined;
});

watch(selectedDay, () => {
  mapSelection.value = undefined;
  mapFocus.value = undefined;
}, { flush: 'sync' });

watch(open, (opening) => {
  if (opening) {
    view.value = 'plan';
  }
});

watch([() => messages.value.length, () => operation.value === 'preview'], () => {
  const viewport = scroll.value?.viewport;
  if (viewport && !preview.value) {
    viewport.scrollTop = viewport.scrollHeight;
  }
}, { flush: 'post' });

watch(preview, (result, previous) => {
  const viewport = scroll.value?.viewport;
  if (result && !previous && viewport && program.value && (!narrower.value || view.value === 'plan')) {
    viewport.scrollTop += program.value.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  }
}, { flush: 'post' });

async function showDay(day: number) {
  selectedDay.value = String(day);
  mapFocus.value = undefined;
  view.value = 'map';
  if (narrower.value) {
    await nextTick();
    mapPanel.value?.querySelector<HTMLInputElement>('input:checked')?.focus({ preventScroll: true });
  }
}

function showPlace(day: number, place: AiTripSuggestedPlace) {
  void showDay(day);
  mapSelection.value = { kind: 'poi', id: place.id };
  mapFocus.value = { ...mapSelection.value, position: place.position };
}

async function submitPlace(day: number, placeId: string, event: MouseEvent) {
  const control = event.currentTarget;
  const section = control instanceof HTMLElement ? control.closest('.planner-day') : null;
  await addPlace(day, placeId);
  if (recalculatedDay.value === day && document.activeElement === document.body) {
    await nextTick();
    section?.querySelector<HTMLElement>('h4')?.focus({ preventScroll: true });
  }
}

function selectPoint(selection: MapSelection) {
  if (selection.kind === 'point' || selection.kind === 'poi') {
    mapSelection.value = selection;
  }
}

function destination(value: PlannerCity) {
  return t('destinations.' + value);
}

async function restart() {
  reset();
  view.value = 'plan';
  await nextTick();
  composer.value?.querySelector('input')?.focus({ preventScroll: true });
}

function distance(meters: number) {
  const useKilometers = meters >= 1000;
  return new Intl.NumberFormat(locale.value, {
    style: 'unit',
    unit: useKilometers ? 'kilometer' : 'meter',
    maximumFractionDigits: useKilometers ? 1 : 0,
  }).format(useKilometers ? meters / 1000 : meters);
}

function duration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes >= 60
    ? t('durationHours', { hours: Math.trunc(minutes / 60), minutes: minutes % 60 })
    : t('duration', { minutes });
}

function sourceHref(source: string) {
  if (!URL.canParse(source)) {
    return undefined;
  }
  const url = new URL(source);
  return url.origin === 'https://www.openstreetmap.org' && !url.username && !url.password
    && /^\/(?:node|way|relation)\/\d+$/u.test(url.pathname)
    ? url.origin + url.pathname
    : undefined;
}
</script>

<template>
  <UiDialog
    v-model="open"
    class="planner-dialog"
    layout="landscape"
    :persistent="operation === 'save'"
    size="xlarge"
    :title="$t('workspace.aiAssistant')"
  >
    <div v-if="open" class="planner-shell">
      <UiSegmented
        v-if="narrower"
        v-model="view"
        class="planner-view"
        :label="t('viewPicker')"
        :options="viewOptions"
        variant="tabs"
      />
      <div class="planner-grid">
        <section
          v-show="!narrower || view === 'plan'"
          :aria-label="t('plan')"
          class="planner-chat"
        >
          <UiScrollArea ref="scroll" class="planner-scroll">
            <div class="planner-conversation">
              <UiSegmented
                class="planner-city"
                :disabled="!canChooseCity"
                :label="t('cityPicker')"
                :model-value="city"
                :options="cityOptions"
                @update:model-value="chooseCity"
              />
              <div :aria-label="t('transcript')" class="planner-messages" role="log">
                <PlannerMessage :author="t('plannerName')">{{ t('welcome') }}</PlannerMessage>
                <template v-for="(message, index) in messages" :key="index">
                  <PlannerMessage :author="member?.display_name || t('traveler')" :avatar-url="member?.avatar?.url" own>
                    {{ message.text }}
                  </PlannerMessage>
                  <PlannerMessage v-if="message.needsClarification" :author="t('plannerName')">
                    {{ t('clarify') }}
                  </PlannerMessage>
                </template>
              </div>

              <div v-if="operation === 'preview'" aria-hidden="true" class="planner-loading">
                <UiSkeleton />
                <UiSkeleton />
                <UiSkeleton />
              </div>

              <article v-if="preview" ref="program" class="planner-program">
                <header>
                  <div class="planner-program-author">
                    <TrulyaAvatar />
                    <strong>{{ t('plannerName') }}</strong>
                  </div>
                  <h3>{{ t('tripPlan', { city: destination(activeCity) }) }}</h3>
                  <p class="tk-muted">{{ t('estimate') }}</p>
                </header>
                <section
                  v-for="day in preview.days"
                  :key="day.day"
                  :aria-label="t('day', { day: day.day })"
                  class="planner-day"
                  :data-active="selectedDay === String(day.day) || undefined"
                >
                  <header class="planner-day-header">
                    <div class="planner-day-copy">
                      <h4 tabindex="-1">{{ t('day', { day: day.day }) }} · {{ day.area }}</h4>
                      <p class="tk-muted">{{ distance(day.distance_m) }} · {{ duration(day.duration_s) }}</p>
                    </div>
                    <UiButton
                      :aria-label="t('dayMap', { day: day.day })"
                      variant="ghost"
                      @click="showDay(day.day)"
                    >
                      {{ t('onMap') }}
                    </UiButton>
                  </header>
                  <ol class="planner-stops">
                    <li v-for="stop in day.stops" :key="stop.id">
                      <a
                        v-if="sourceHref(stop.source_url)"
                        :href="sourceHref(stop.source_url)"
                        rel="noopener noreferrer"
                        target="_blank"
                      >
                        {{ stop.name }}<span class="tk-sr-only"> · {{ t('source') }}</span>
                      </a>
                      <span v-else>{{ stop.name }}</span>
                    </li>
                  </ol>
                  <div v-if="showSuggestions" class="planner-nearby">
                    <h5>{{ t('suggestions') }}</h5>
                    <ul v-if="day.suggestions?.length" :aria-label="t('suggestions')" class="planner-suggestions">
                      <li v-for="place in day.suggestions" :key="place.id" class="planner-suggestion">
                        <div class="planner-suggestion-copy">
                          <a
                            v-if="sourceHref(place.source_url)"
                            :href="sourceHref(place.source_url)"
                            rel="noopener noreferrer"
                            target="_blank"
                          >
                            {{ place.name }}<span class="tk-sr-only"> · {{ t('source') }}</span>
                          </a>
                          <span v-else>{{ place.name }}</span>
                          <small class="tk-muted">{{ t('category.' + place.category) }}</small>
                        </div>
                        <UiButton
                          :aria-label="t('showPlace', { name: place.name })"
                          icon-only
                          :title="t('showPlace', { name: place.name })"
                          variant="ghost"
                          @click="showPlace(day.day, place)"
                        >
                          <UiIcon name="mapPin" />
                        </UiButton>
                        <UiButton
                          :aria-label="t('addPlace', { name: place.name })"
                          :disabled="!canAdd"
                          icon-only
                          :title="t('addPlace', { name: place.name })"
                          @click="submitPlace(day.day, place.id, $event)"
                        >
                          <UiIcon name="plus" />
                        </UiButton>
                      </li>
                    </ul>
                    <p v-else class="tk-muted">{{ t('emptySuggestions') }}</p>
                  </div>
                  <p aria-live="polite" class="planner-recalculated tk-muted">
                    {{ recalculatedDay === day.day ? t('recalculated', { day: day.day }) : '' }}
                  </p>
                </section>
              </article>

            </div>
          </UiScrollArea>

          <form
            ref="composer"
            class="planner-composer"
            novalidate
            @submit.prevent="send(prompt)"
          >
            <UiTextField
              v-model="prompt"
              autocomplete="off"
              :disabled="Boolean(operation || confirmation || sessionBlocked)"
              :error="promptError"
              :label="t('input')"
              :maxlength="plannerPromptLimit"
              name="planner-message"
              required
              @blur="touched = !operation"
            />
            <UiButton
              :aria-label="t('send')"
              :disabled="!canSend"
              icon-only
              type="submit"
              variant="primary"
            >
              <UiIcon name="paperPlane" />
            </UiButton>
          </form>
        </section>

        <section
          v-if="!narrower || view === 'map'"
          ref="mapPanel"
          :aria-label="t('mapRegion', { city: destination(activeCity) })"
          class="planner-map"
        >
          <UiSegmented
            v-if="preview"
            v-model="selectedDay"
            class="planner-days"
            :label="t('dayPicker')"
            :options="dayOptions"
            variant="tabs"
          />
          <div class="planner-map-body">
            <RouteMap
              :center="mapCenter"
              :focus="mapFocus"
              kit-zoom
              loading-view="surface"
              :points="points"
              :pois="pois"
              :route-key="routeKey"
              :selection="mapSelection"
              :style-url="routeMapStyle || undefined"
              :tracks="tracks"
              :unavailable-text="t('unavailableMap')"
              @select="selectPoint"
            />
            <p v-if="!preview && !operation" class="planner-map-note">{{ t('mapEmpty') }}</p>
          </div>
        </section>
      </div>

      <p aria-live="polite" class="tk-sr-only">{{ preview ? t('programReady') : '' }}</p>
      <div v-if="status" class="planner-actions-context">
        <UiStatus :tone="statusTone">
          {{ status }}
        </UiStatus>
        <UiButton v-if="calculating" variant="ghost" @click="cancel">{{ t('stop') }}</UiButton>
        <UiButton v-else-if="canRetryPreview" variant="ghost" @click="build">
          {{ t(feedback === 'expired' ? 'refresh' : 'retry') }}
        </UiButton>
      </div>
      <footer class="planner-actions">
        <UiButton
          v-if="messages.length && !operation && !confirmation"
          class="planner-restart"
          size="sm"
          variant="ghost"
          @click="restart"
        >
          {{ t('startOver') }}
        </UiButton>
        <UiButton
          class="planner-save"
          :disabled="!canSave"
          :loading="operation === 'save'"
          variant="primary"
          @click="save"
        >
          {{ t(confirmation ? 'openDraft' : 'save') }}
        </UiButton>
      </footer>
    </div>
  </UiDialog>
</template>

<style scoped src="./ai-trip-planner.css"></style>
