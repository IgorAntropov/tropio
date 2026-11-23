<script setup lang="ts">
import {
  UiAvatar,
  UiSegmented,
} from '@fsd/shared/ui/kit';
import {
  weekendDays,
  weekendInterests,
  weekendPlaceSources,
  weekendSchedule,
} from '../model/landing-weekend';
import type {
  WeekendDay,
  WeekendInterest,
} from '../model/landing-weekend';
import authorAvatar from './assets/feed-anya.webp';

const { t } = useI18n();
const interest = ref<WeekendInterest>('nature');
const day = ref<WeekendDay>('saturday');
const dayStart = useTemplateRef('dayStart');
const announce = ref(false);
const interactive = ref(false);
onMounted(() => {
  interactive.value = true;
});
const interestOptions = computed(() => weekendInterests.map(value => ({ value, label: t(`landing.assistant.interests.${value}`) })));
const dayOptions = computed(() => weekendDays.map(value => ({ value, label: t(`landing.assistant.days.${value}`) })));
const status = computed(() => {
  if (!announce.value) {
    return '';
  }
  const places = weekendSchedule[day.value]
    .filter(entry => entry.kind === 'activity')
    .map(entry => t(`landing.assistant.places.${entry[interest.value].place}.name`));
  return t('landing.assistant.announcement', {
    day: t(`landing.assistant.plan.${day.value}`),
    interest: t(`landing.assistant.interests.${interest.value}`),
    places: places.join(', '),
  });
});

function selectInterest(value: string) {
  if (value === 'nature' || value === 'museums') {
    interest.value = value;
    announce.value = true;
  }
}

async function selectDay(value: string) {
  if (value !== 'saturday' && value !== 'sunday') {
    return;
  }
  const anchor = dayStart.value;
  const pinned = anchor && anchor.getBoundingClientRect().top < -8;
  day.value = value;
  announce.value = true;
  if (pinned) {
    await nextTick();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    anchor.scrollIntoView({ block: 'start', behavior: reduced ? 'instant' : 'smooth' });
  }
}
</script>

<template>
  <section
    id="assistant"
    aria-labelledby="assistant-title"
    :data-day="day"
    :data-interest="interest"
  >
    <div class="assistant-layout">
      <div class="assistant-intro">
        <h2 id="assistant-title">{{ t('landing.assistant.title') }}</h2>
        <p class="assistant-intro-copy">{{ t('landing.assistant.description') }}</p>
        <figure id="assistant-request">
          <figcaption>
            <UiAvatar
              class="assistant-author"
              :name="t('landing.together.applicant')"
              presence="online"
              :src="authorAvatar"
            />
            <span><strong>{{ t('landing.together.applicant') }}</strong> <span class="assistant-origin">{{ t('landing.assistant.origin') }}</span></span>
          </figcaption>
          <blockquote><p class="assistant-request-text">{{ t('landing.chat.invitation') }}</p></blockquote>
        </figure>
      </div>
      <article id="assistant-draft" aria-labelledby="assistant-trip-title">
        <div class="assistant-cover">
          <p class="assistant-draft-label"><span aria-hidden="true" class="assistant-paper-icon" />{{ t('landing.assistant.draft') }}</p>
          <h3 id="assistant-trip-title">{{ t('landing.assistant.trip') }}</h3>
          <p class="assistant-trip-meta">{{ t('landing.assistant.transport') }} <span aria-hidden="true">·</span> {{ t('landing.assistant.duration') }}</p>
        </div>
        <div class="assistant-plan-content">
          <UiSegmented
            class="assistant-segments"
            :disabled="!interactive"
            :label="t('landing.assistant.interest')"
            :model-value="interest"
            :options="interestOptions"
            @update:model-value="selectInterest"
          />
          <div ref="dayStart" aria-hidden="true" class="assistant-day-start" />
          <UiSegmented
            class="assistant-days"
            :disabled="!interactive"
            :label="t('landing.assistant.day')"
            :model-value="day"
            :options="dayOptions"
            @update:model-value="selectDay"
          >
            <template #suffix="{ value }"><small>{{ t('landing.days.tab', { number: value === 'saturday' ? 1 : 2 }) }}</small></template>
          </UiSegmented>
          <div id="assistant-itinerary">
            <section
              v-for="date in weekendDays"
              :key="date"
              :aria-label="t(`landing.assistant.plan.${date}`)"
              class="assistant-day"
              :data-day="date"
              :hidden="date !== day"
            >
              <div class="assistant-events" :style="{ '--planner-count': weekendSchedule[date].length }">
                <ol
                  v-for="theme in weekendInterests"
                  :key="theme"
                  :aria-hidden="date !== day || theme !== interest"
                  :data-plan="theme"
                  :inert="date !== day || theme !== interest"
                >
                  <li
                    v-for="entry in weekendSchedule[date]"
                    :key="entry.time"
                    class="assistant-event"
                    :data-kind="entry.kind"
                  >
                    <time :datetime="entry.time">{{ entry.time }}</time>
                    <span class="assistant-action">{{ t(`landing.assistant.actions.${entry[theme].action}`) }}</span>
                    <div class="assistant-location">
                      <component
                        :is="weekendPlaceSources[entry[theme].place] ? 'a' : 'div'"
                        :class="weekendPlaceSources[entry[theme].place] ? 'assistant-place-source' : 'assistant-place'"
                        :href="weekendPlaceSources[entry[theme].place] ?? undefined"
                        :rel="weekendPlaceSources[entry[theme].place] ? 'noopener noreferrer' : undefined"
                        :target="weekendPlaceSources[entry[theme].place] ? '_blank' : undefined"
                      >
                        <strong class="assistant-stop-name">{{ t(`landing.assistant.places.${entry[theme].place}.name`) }}</strong>
                        <span class="assistant-address">{{ t(`landing.assistant.places.${entry[theme].place}.address`) }}</span>
                        <span v-if="weekendPlaceSources[entry[theme].place]" class="tk-sr-only">{{ t('landing.assistant.source') }}</span>
                      </component>
                    </div>
                  </li>
                </ol>
              </div>
            </section>
          </div>
          <i18n-t
            class="assistant-source-note"
            keypath="landing.assistant.note"
            scope="global"
            tag="p"
          >
            <template #date><time datetime="2026-11-23">{{ t('landing.assistant.date') }}</time></template>
          </i18n-t>
          <p id="assistant-plan-status" class="tk-sr-only" role="status">{{ status }}</p>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped src="@fsd/pages/landing/ui/landing-assistant.css"></style>
