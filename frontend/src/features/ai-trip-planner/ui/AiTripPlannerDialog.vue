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
import { RouteMap } from '@fsd/shared/map';
import type {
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
import { plannerPromptLimit } from '../model/planner-prompt';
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
      welcome: 'Помогу составить пеший маршрут на три дня по Томску. Можешь начать с готового запроса или написать свой.',
      quickStart: 'Три дня пешком по Томску',
      quickCulture: 'Больше культуры',
      quickWalks: 'Больше прогулок',
      clarify: 'Пока доступны три пеших дня в Томске. Попробуй написать «Три дня пешком по Томску с музеями» или выбрать готовый запрос.',
      input: 'Сообщение',
      inputRequired: 'Напиши сообщение.',
      inputTooLong: 'Сообщение должно быть не длиннее {limit} символов.',
      send: 'Отправить',
      transcript: 'Текущий диалог',
      tripPlan: 'Три пеших дня по Томску',
      programReady: 'План трёх дней готов. Можно посмотреть маршруты и сохранить черновик.',
      estimate: 'Время указано для ходьбы между остановками.',
      source: 'Источник в OpenStreetMap',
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
      mapRegion: 'Карта маршрутов по Томску',
      loading: 'Подбираем места и рассчитываем маршруты',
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
  prompt, messages, interests, preview, operation, feedback, touched, sessionBlocked, confirmation,
  canSend, canSave, build, send, save, cancel, reset,
} = useAiTripPlanner(() => open.value, props.openDraft);
const { public: { routeMapStyle } } = useRuntimeConfig();
const workspaceMember = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const member = computed(() => browserSession?.profile.value ?? workspaceMember.value);

const tomsk = { lon: 84.9745, lat: 56.4894 };
const narrower = ref(false);
const view = ref('plan');
const selectedDay = ref('all');
const mapSelection = ref<MapSelection>();
const mapPanel = useTemplateRef<HTMLElement>('mapPanel');
const scroll = useTemplateRef('scroll');
const program = useTemplateRef('program');
const quickActions = useTemplateRef('quickActions');
let narrowScreen: MediaQueryList | undefined;

const quickPrompts = computed(() => interests.value
  ? [t('quickCulture'), t('quickWalks')]
  : [t('quickStart')]);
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
const routeKey = computed(() => [preview.value?.version_id, selectedDay.value].join(':'));
const status = computed(() => {
  if (operation.value === 'preview') {
    return t('loading');
  }
  if (operation.value === 'save') {
    return t(confirmation.value ? 'opening' : 'saving');
  }
  return feedback.value ? t('feedback.' + feedback.value) : '';
});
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

watch(preview, () => {
  selectedDay.value = 'all';
  mapSelection.value = undefined;
});

watch(selectedDay, () => {
  mapSelection.value = undefined;
});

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

watch(preview, (result) => {
  const viewport = scroll.value?.viewport;
  if (result && viewport && program.value && (!narrower.value || view.value === 'plan')) {
    viewport.scrollTop += program.value.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  }
}, { flush: 'post' });

async function showDay(day: number) {
  selectedDay.value = String(day);
  view.value = 'map';
  if (narrower.value) {
    await nextTick();
    mapPanel.value?.querySelector<HTMLInputElement>('input:checked')?.focus({ preventScroll: true });
  }
}

function selectPoint(selection: MapSelection) {
  if (selection.kind === 'point') {
    mapSelection.value = selection;
  }
}

async function restart() {
  reset();
  view.value = 'plan';
  await nextTick();
  quickActions.value?.querySelector('button')?.focus();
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
                  <h3>{{ t('tripPlan') }}</h3>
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
                      <h4>{{ t('day', { day: day.day }) }} · {{ day.area }}</h4>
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
                </section>
              </article>

              <div v-if="!operation && !confirmation && !sessionBlocked" ref="quickActions" class="planner-quick">
                <UiButton
                  v-for="option in quickPrompts"
                  :key="option"
                  size="md"
                  @click="send(option)"
                >
                  {{ option }}
                </UiButton>
              </div>
            </div>
          </UiScrollArea>

          <form class="planner-composer" novalidate @submit.prevent="send(prompt)">
            <UiTextField
              v-model="prompt"
              autocomplete="off"
              :disabled="Boolean(operation || confirmation || sessionBlocked)"
              :error="promptError"
              :label="t('input')"
              :maxlength="plannerPromptLimit"
              name="planner-message"
              required
              @blur="touched = true"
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
          :aria-label="t('mapRegion')"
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
              :center="tomsk"
              kit-zoom
              loading-view="surface"
              :points="points"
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
        <UiStatus v-if="status" :tone="operation ? 'pending' : feedback === 'cancelled' ? 'muted' : 'warning'">
          {{ status }}
        </UiStatus>
        <UiButton v-if="operation === 'preview'" variant="ghost" @click="cancel">{{ t('stop') }}</UiButton>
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
