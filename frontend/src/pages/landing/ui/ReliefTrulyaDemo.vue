<script setup lang="ts">
import {
  PlannerMessage,
  TrulyaAvatar,
} from '@fsd/features/ai-trip-planner/preview';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiDialog,
  UiScrollArea,
  UiSegmented,
  UiTextField,
} from '@fsd/shared/ui/kit';
import {
  weekendDays,
  weekendPlaceSources,
  weekendSchedule,
} from '../model/landing-weekend';
import type { WeekendDay } from '../model/landing-weekend';
import { resolveDemoPrompt } from '../model/relief-demo-plan';
import type { DemoPlan } from '../model/relief-demo-plan';
import ReliefDemoMap from './ReliefDemoMap.vue';

type Reply = { id: number; author: 'user' | 'trulya'; text: string; retry?: boolean };
type Request = { result: DemoPlan };
type Phase = 'looking' | 'arranging';

const emit = defineEmits<{ choose: [plan: DemoPlan] }>();

const { t, locale } = useI18n();
const { app: { baseURL } } = useRuntimeConfig();
const trulyaAvatarUrl = baseURL + 'landing/relief/trulya.svg';
const messages = ref<Reply[]>([]);
const interactive = ref(false);
const prompt = ref('');
const plan = ref<DemoPlan | null>(null);
const phase = ref<Phase | null>(null);
const chosen = ref(false);
const programOpen = ref(false);
const day = ref<WeekendDay>('saturday');
const activeStop = ref<string>();
const placeOpen = ref(false);
const log = useTemplateRef('log');
const closeTarget = shallowRef<HTMLElement>();
const lastRequest = shallowRef<Request>();
let sequence = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

onMounted(() => {
  interactive.value = true;
});

const dayOptions = computed(() => weekendDays.map(value => ({
  value,
  label: t(`landing.assistant.days.${value}`),
})));
const days = computed({
  get: () => day.value,
  set: (value: string) => {
    day.value = value === 'sunday' ? 'sunday' : 'saturday';
    activeStop.value = undefined;
  },
});
const suggestions = computed(() => plan.value
  ? [
      t(plan.value.interest === 'nature' ? 'relief.museumPrompt' : 'relief.naturePrompt'),
      t(plan.value.group === 2 ? 'relief.moreGroupPrompt' : 'relief.groupPrompt'),
    ]
  : [t('relief.seedButton')]);
const events = computed(() => {
  const interest = plan.value?.interest ?? 'nature';
  return weekendSchedule[day.value].map((event, index) => {
    const { place, action } = event[interest];
    return {
      id: `${day.value}-${index}`,
      kind: event.kind,
      time: event.time,
      name: t(`landing.assistant.places.${place}.name`),
      address: t(`landing.assistant.places.${place}.address`),
      action: t(`landing.assistant.actions.${action}`),
      source: weekendPlaceSources[place],
    };
  });
});
const mapStops = computed(() => events.value.filter(event => (
  ['departure', 'activity', 'checkin', 'return'].includes(event.kind)
)));
const currentStop = shallowRef<(typeof events.value)[number]>();
const groupLabel = computed(() => {
  const count = plan.value?.group ?? 4;
  const category = new Intl.PluralRules(locale.value).select(count);
  return t(`relief.groupCount.${category}`, { count });
});

function add(author: Reply['author'], text: string, retry = false) {
  messages.value.push({
    id: ++sequence,
    author,
    text,
    retry,
  });
}

function clearTimer() {
  clearTimeout(timer);
  timer = undefined;
  phase.value = null;
}

function prepare(request: Request) {
  clearTimer();
  lastRequest.value = request;
  phase.value = 'looking';
  timer = setTimeout(() => {
    phase.value = 'arranging';
    timer = setTimeout(() => {
      const updated = !!plan.value;
      plan.value = request.result;
      chosen.value = false;
      activeStop.value = undefined;
      const interest = t(`relief.${request.result.interest}`);
      add('trulya', t(updated ? 'relief.resultUpdate' : 'relief.result', { group: groupLabel.value, interest }));
      clearTimer();
    }, 680);
  }, 420);
}

function send(value: string) {
  const text = value.trim();
  if (!text || phase.value) {
    return;
  }
  prompt.value = '';
  add('user', text);
  const result = resolveDemoPrompt(text, plan.value);
  if (!result) {
    lastRequest.value = undefined;
    add('trulya', t('relief.supported'));
    return;
  }
  prepare({ result });
}

function start() {
  if (!messages.value.length) {
    send(t('relief.seed'));
  }
}

function cancel() {
  clearTimer();
  add('trulya', t('relief.cancelled'), true);
}

function retry() {
  if (lastRequest.value && !phase.value) {
    prepare(lastRequest.value);
  }
}

function reset() {
  clearTimer();
  lastRequest.value = undefined;
  messages.value = [];
  prompt.value = '';
  plan.value = null;
  day.value = 'saturday';
  activeStop.value = undefined;
  programOpen.value = false;
  chosen.value = false;
}

function choosePlan() {
  if (plan.value && !phase.value && !chosen.value) {
    chosen.value = true;
    emit('choose', { ...plan.value });
  }
}

function openStop(id: string, event: MouseEvent) {
  closeTarget.value = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
  activeStop.value = id;
  currentStop.value = events.value.find(event => event.id === id);
  placeOpen.value = !!currentStop.value;
}

watch([() => messages.value.length, phase], () => {
  const viewport = log.value?.viewport;
  if (viewport) {
    viewport.scrollTop = viewport.scrollHeight;
  }
}, { flush: 'post' });

onScopeDispose(clearTimer);
defineExpose({ start });
</script>

<template>
  <div class="trulya-demo">
    <div class="trulya-intro">
      <TrulyaAvatar :src="trulyaAvatarUrl" />
      <div>
        <h2 id="trulya-title">{{ t('relief.demoHeading') }}</h2>
        <p>{{ t('relief.demoCaption') }}</p>
      </div>
    </div>

    <div class="trulya-workspace">
      <section aria-labelledby="trulya-chat-title" class="trulya-chat">
        <header class="trulya-chat-heading">
          <h3 id="trulya-chat-title">{{ t('relief.conversation') }}</h3>
          <UiButton
            v-if="messages.length"
            size="md"
            variant="ghost"
            @click="reset"
          >{{ t('relief.reset') }}</UiButton>
        </header>
        <UiScrollArea
          ref="log"
          aria-labelledby="trulya-chat-title"
          aria-live="polite"
          class="trulya-log"
          role="log"
          tabindex="0"
        >
          <PlannerMessage :author="t('relief.demoHeading')" :avatar-url="trulyaAvatarUrl">{{ t('relief.openLine') }}</PlannerMessage>
          <PlannerMessage
            v-for="(message, index) in messages"
            :key="message.id"
            :action="message.retry && index === messages.length - 1 && !phase ? { label: t('relief.retry'), icon: 'retry' } : undefined"
            :author="t(message.author === 'user' ? 'relief.self' : 'relief.demoHeading')"
            :avatar-url="message.author === 'user' ? undefined : trulyaAvatarUrl"
            :own="message.author === 'user'"
            @action="retry"
          >{{ message.text }}</PlannerMessage>
          <PlannerMessage
            v-if="phase"
            :action="{ label: t('relief.cancel'), icon: 'close' }"
            :author="t('relief.demoHeading')"
            :avatar-url="trulyaAvatarUrl"
            @action="cancel"
          >{{ t(`relief.${phase}`) }}</PlannerMessage>
        </UiScrollArea>
        <div class="trulya-chat-controls">
          <div class="trulya-suggestions">
            <UiButton
              v-for="suggestion in suggestions"
              :key="suggestion"
              :disabled="!interactive || !!phase"
              variant="secondary"
              @click="send(plan ? suggestion : t('relief.seed'))"
            >{{ suggestion }}</UiButton>
          </div>
          <form class="trulya-composer" @submit.prevent="send(prompt)">
            <UiTextField
              v-model="prompt"
              autocomplete="off"
              :disabled="!interactive || !!phase"
              :label="t('relief.message')"
              :maxlength="250"
              name="trulya-demo-prompt"
            />
            <UiButton
              :aria-label="t('relief.send')"
              :disabled="!interactive || !prompt.trim() || !!phase"
              icon-only
              size="lg"
              type="submit"
              variant="primary"
            ><UiIcon name="paperPlane" /></UiButton>
          </form>
          <a v-if="plan" class="tk-text-link trulya-plan-link" href="#trip-plan">{{ t('relief.planLink') }}</a>
        </div>
      </section>

      <section id="trip-plan" :aria-label="t('relief.planRegion')" class="trulya-plan">
        <header class="trulya-plan-heading">
          <div>
            <h3>{{ t('relief.overviewTitle') }}</h3>
            <p>{{ t('relief.metaOverview') }}<template v-if="plan"> · {{ groupLabel }}</template></p>
          </div>
          <UiSegmented
            v-if="plan"
            v-model="days"
            :label="t('landing.assistant.day')"
            :options="dayOptions"
          />
        </header>

        <div class="trulya-map-frame" :data-ready="!!plan || undefined">
          <ReliefDemoMap
            v-if="plan"
            :active-id="activeStop"
            :day="day"
            :interest="plan.interest"
            :stops="mapStops"
            @select="openStop"
          />
          <div v-else class="trulya-map-empty">
            <UiIcon name="route" />
            <h4>{{ t(phase ? 'relief.preparingTitle' : 'relief.mapStartTitle') }}</h4>
            <p>{{ t(phase ? `relief.${phase}` : 'relief.mapStartBody') }}</p>
          </div>
        </div>

        <div v-if="plan" class="trulya-plan-body">
          <UiButton
            :aria-expanded="programOpen"
            class="trulya-program-toggle"
            variant="ghost"
            @click="programOpen = !programOpen"
          >
            {{ t(programOpen ? 'relief.programClose' : 'relief.program') }}
            <template #trailing><UiIcon class="trulya-program-arrow" name="arrowLeft" /></template>
          </UiButton>
          <ol v-if="programOpen" class="trulya-program">
            <li v-for="event in events" :key="event.id">
              <time :datetime="event.time">{{ event.time }}</time>
              <UiButton class="trulya-stop" variant="ghost" @click="openStop(event.id, $event)">
                <span><strong>{{ event.name }}</strong><small>{{ event.action }}</small></span>
                <template #trailing><UiIcon class="trulya-stop-arrow" name="arrowLeft" /></template>
              </UiButton>
            </li>
          </ol>
          <div class="trulya-choice">
            <UiButton
              :disabled="chosen || !!phase"
              variant="secondary"
              @click="choosePlan"
            >{{ t(chosen ? 'relief.chosen' : 'relief.choose') }}</UiButton>
            <template v-if="chosen">
              <p role="status">{{ t('relief.chosenText') }}</p>
              <a class="tk-text-link trulya-next" href="#roles">{{ t('reliefRoles.continue') }} <UiIcon class="trulya-program-arrow" name="arrowLeft" /></a>
            </template>
          </div>
        </div>
      </section>
    </div>

    <UiDialog
      v-if="currentStop"
      v-model="placeOpen"
      :subtitle="currentStop.action"
      :title="currentStop.name"
      @closed="closeTarget?.focus()"
    >
      <div class="trulya-place">
        <p><time :datetime="currentStop.time">{{ currentStop.time }}</time> · {{ currentStop.address }}</p>
        <a
          v-if="currentStop.source"
          class="tk-text-link"
          :href="currentStop.source"
          rel="noopener noreferrer"
          target="_blank"
        >{{ t('relief.sourceOpen') }}</a>
      </div>
    </UiDialog>
  </div>
</template>

<style scoped src="./relief-trulya.css"></style>
