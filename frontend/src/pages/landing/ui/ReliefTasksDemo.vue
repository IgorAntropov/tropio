<script setup lang="ts">
import { UiIcon } from '@fsd/shared/ui/icon';
import { UiSegmented } from '@fsd/shared/ui/kit';
import {
  weekendFirstVisit,
  weekendSchedule,
} from '../model/landing-weekend';

defineProps<{ firstStop: string }>();
const { t } = useI18n();
const { app: { baseURL } } = useRuntimeConfig();
const items = ['water', 'raincoat', 'snack', 'charger'] as const;
const views = ['personal', 'published'] as const;
const view = ref<string>('personal');
const packed = ref<(typeof items[number])[]>([]);
const ready = ref(false);
const departure = weekendSchedule.saturday.find(stop => stop.kind === 'departure')!;
const visitTime = weekendFirstVisit.time;
const personal = computed(() => view.value === 'personal');
const readyToLeave = computed(() => packed.value.length === items.length);
const viewOptions = computed(() => views.map(value => ({
  value,
  label: t(`reliefTasks.${value}`),
})));

onMounted(() => {
  ready.value = true;
});
</script>

<template>
  <div class="relief-tasks">
    <header class="relief-tasks-intro">
      <h2 id="relief-tasks-title">{{ t('reliefTasks.title') }}</h2>
      <p>{{ t('reliefTasks.intro') }}</p>
    </header>

    <div class="relief-tasks-grid">
      <article aria-labelledby="relief-tasks-list-title" class="relief-tasks-card">
        <header>
          <h3 id="relief-tasks-list-title">{{ t('tripDrafts.gear.title') }}</h3>
          <UiSegmented
            v-model="view"
            class="relief-tasks-switch"
            :disabled="!ready"
            :label="t('reliefTasks.views')"
            :options="viewOptions"
          />
        </header>

        <div v-if="personal" class="relief-tasks-progress" :data-complete="readyToLeave || undefined">
          <p aria-atomic="true" role="status">
            {{ t(readyToLeave ? 'reliefTasks.ready' : 'landing.preparation.packed', { count: packed.length, total: items.length }) }}
          </p>
          <progress aria-hidden="true" :max="items.length" :value="packed.length" />
        </div>
        <p v-else class="relief-tasks-progress">{{ t('reliefTasks.publishedHint') }}</p>

        <ul aria-labelledby="relief-tasks-list-title" class="relief-tasks-list">
          <li v-for="item in items" :key="item" :data-checked="personal && packed.includes(item) || undefined">
            <component :is="personal ? 'label' : 'div'" class="relief-tasks-item">
              <span>
                <strong>{{ t(`landing.preparation.items.${item}`) }}</strong>
                <small>{{ t(`reliefTasks.${item}`) }}</small>
              </span>
              <input
                v-if="personal"
                v-model="packed"
                autocomplete="off"
                :disabled="!ready"
                type="checkbox"
                :value="item"
              >
            </component>
          </li>
        </ul>
      </article>

      <aside aria-labelledby="relief-tasks-trip-title" class="relief-tasks-trip">
        <header>
          <div>
            <h3 id="relief-tasks-trip-title">{{ t('landing.assistant.trip') }}</h3>
            <p>{{ t('reliefRoles.route') }}</p>
          </div>
          <img
            alt=""
            decoding="async"
            height="320"
            loading="lazy"
            :src="baseURL + 'landing/relief/equipment-kit.webp'"
            width="480"
          >
        </header>
        <dl class="relief-tasks-schedule">
          <div>
            <dt><UiIcon name="clock" />{{ t('reliefTasks.departure') }}</dt>
            <dd>{{ t('reliefRoles.weekendProgram') }}, <time :datetime="departure.time">{{ departure.time }}</time></dd>
          </div>
          <div>
            <dt><UiIcon name="mapPin" />{{ t('reliefTasks.visit') }}, <time :datetime="visitTime">{{ visitTime }}</time></dt>
            <dd>{{ firstStop }}</dd>
          </div>
        </dl>
        <a class="tk-text-link" href="#chat">{{ t('reliefTasks.meeting') }}</a>
      </aside>
    </div>
  </div>
  <a class="relief-tasks-next tk-text-link" href="#achievements">{{ t('reliefAwards.open') }}</a>
</template>

<style scoped src="@fsd/pages/landing/ui/relief-tasks.css"></style>
