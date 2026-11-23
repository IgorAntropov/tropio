<script setup lang="ts">
import { TravelerRating } from '@fsd/entities/traveler';
import { UiAvatar } from '@fsd/shared/ui/kit';
import { landingDays } from '../model/landing-days';
import authorAvatar from './assets/feed-anya.webp';
import hostAvatar from './assets/feed-ilya.webp';

const props = defineProps<{ dayIndex: number }>();
const { t } = useI18n();
const day = computed(() => landingDays[props.dayIndex]!);
const kinds = ['award', 'host'] as const;
type Detail = typeof kinds[number];
const dialogs = useTemplateRef<HTMLDialogElement[]>('dialogs');
const interactive = ref(false);
let opener: HTMLButtonElement | null = null;
let activeDialog: HTMLDialogElement | null = null;

function showDetail(kind: Detail, event: MouseEvent) {
  const element = dialogs.value?.find(dialog => dialog.id === 'feed-' + kind + '-dialog');
  if (!element || element.open) {
    return;
  }
  opener = event.currentTarget as HTMLButtonElement;
  activeDialog = element;
  element.showModal();
}

function dismissBackdrop(event: MouseEvent) {
  const dialog = event.currentTarget as HTMLDialogElement;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
    dialog.close();
  }
}

function restoreFocus() {
  activeDialog = null;
  opener?.focus({ preventScroll: true });
  opener = null;
}

onMounted(() => {
  interactive.value = true;
});
onBeforeUnmount(() => {
  opener = null;
  activeDialog?.close();
});
</script>

<template>
  <section id="feed" aria-labelledby="feed-title">
    <svg
      aria-hidden="true"
      class="feed-symbols"
      height="0"
      width="0"
    >
      <defs>
        <symbol id="feed-medal" viewBox="0 0 64 70">
          <path d="m18 43-3 23 12-6 6 8 5-23" fill="#448575" />
          <path d="m33 45 8 22 4-9 12 3-9-22" fill="#2c6659" />
          <circle
            cx="32"
            cy="29"
            fill="#f7e4b4"
            r="27"
            stroke="#825b28"
            stroke-width="2"
          />
          <circle
            cx="32"
            cy="29"
            fill="none"
            r="23"
            stroke="#a77235"
            stroke-dasharray="2.2 2.8"
            stroke-width="1.4"
          />
          <circle
            cx="42"
            cy="20"
            fill="#d48b42"
            r="3.8"
          />
          <path
            d="m14 42 11-23 8 14 5-9 12 18Z"
            fill="#416c55"
            stroke="#345846"
            stroke-linejoin="round"
            stroke-width="1.4"
          />
          <path d="m21 28 4-9 5 9-4-2-2 3Z" fill="#fff4d6" />
          <path
            d="M20 46h24"
            stroke="#a27236"
            stroke-linecap="round"
            stroke-width="1.4"
          />
        </symbol>
        <symbol id="feed-chevron" viewBox="0 0 20 20">
          <path
            d="m8 5 5 5-5 5"
            fill="none"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="1.7"
          />
        </symbol>
        <symbol id="feed-cross" viewBox="0 0 24 24">
          <path
            d="m6 6 12 12M18 6 6 18"
            fill="none"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-width="1.7"
          />
        </symbol>
      </defs>
    </svg>
    <div class="feed-layout">
      <header class="feed-intro">
        <h2 id="feed-title">{{ t('landing.feed.heading') }} <span>{{ t('landing.feed.headingEnd') }}</span></h2>
        <p>{{ t('landing.feed.hint') }}</p>
      </header>
      <article aria-labelledby="feed-post-title" class="feed-post">
        <header class="feed-post-author">
          <UiAvatar
            class="feed-avatar"
            :name="t('landing.together.applicant')"
            presence="online"
            :src="authorAvatar"
          />
          <div>
            <strong>{{ t('landing.together.applicant') }}</strong>
            <p>{{ t('landing.feed.today') }} <span aria-hidden="true">·</span> {{ t('landing.feed.example') }}</p>
          </div>
        </header>
        <h3 id="feed-post-title">{{ t('landing.feed.postTitle') }}</h3>
        <div class="feed-milestones">
          <button
            id="feed-award-open"
            aria-controls="feed-award-dialog"
            aria-haspopup="dialog"
            :disabled="!interactive"
            type="button"
            @click="showDetail('award', $event)"
          >
            <svg aria-hidden="true" class="feed-medal"><use href="#feed-medal" /></svg>
            <span><small>{{ t('landing.feed.award') }}</small><strong>{{ t('profileOverview.grades.on_the_road_1') }}</strong></span>
            <svg aria-hidden="true" class="feed-chev"><use href="#feed-chevron" /></svg>
          </button>
          <div class="feed-level"><small>{{ t('landing.feed.newLevel') }}</small><strong>{{ t('profileOverview.levels.traveler') }}</strong></div>
        </div>
        <div class="feed-trip">
          <div id="feed-map-slot"><slot /></div>
          <div class="feed-trip-caption">
            <span id="feed-day-number">{{ t('landing.days.tab', { number: dayIndex + 1 }) }}</span>
            <span aria-hidden="true">·</span>
            <span id="feed-day-name">{{ t(day.titleKey) }}</span>
          </div>
        </div>
        <button
          id="feed-host-open"
          aria-controls="feed-host-dialog"
          aria-haspopup="dialog"
          :disabled="!interactive"
          type="button"
          @click="showDetail('host', $event)"
        >
          <UiAvatar class="feed-avatar" :name="t('landing.feed.hostName')" :src="hostAvatar" />
          <span class="feed-host-text"><small>{{ t('landing.feed.host') }}</small><strong>{{ t('landing.feed.hostName') }}</strong></span>
          <svg aria-hidden="true" class="feed-chev"><use href="#feed-chevron" /></svg>
        </button>
      </article>
    </div>
    <dialog
      v-for="kind in kinds"
      :id="'feed-' + kind + '-dialog'"
      :key="kind"
      ref="dialogs"
      :aria-labelledby="'feed-' + kind + '-title'"
      class="feed-dialog"
      @click.self="dismissBackdrop"
      @close="restoreFocus"
    >
      <div class="feed-dialog-head">
        <span>{{ t(kind === 'award' ? 'landing.feed.achievementHeading' : 'landing.feed.host') }}</span>
        <button
          :id="'feed-' + kind + '-close'"
          :aria-label="t('landing.feed.close')"
          autofocus
          class="feed-close"
          type="button"
          @click="activeDialog?.close()"
        ><svg aria-hidden="true"><use href="#feed-cross" /></svg></button>
      </div>
      <template v-if="kind === 'award'">
        <div class="feed-award-detail">
          <svg aria-hidden="true" class="feed-large-medal"><use href="#feed-medal" /></svg>
          <h3 id="feed-award-title">{{ t('profileOverview.grades.on_the_road_1') }}</h3>
          <i18n-t keypath="landing.feed.condition" scope="global" tag="p">
            <template #trips><strong>{{ t('landing.feed.confirmedTrips') }}</strong></template>
          </i18n-t>
        </div>
        <div class="feed-award-level"><small>{{ t('landing.feed.levelAfter') }}</small><strong>{{ t('profileOverview.levels.traveler') }}</strong></div>
      </template>
      <template v-else>
        <div class="feed-profile">
          <UiAvatar class="feed-avatar" :name="t('landing.feed.hostName')" :src="hostAvatar" />
          <div><h3 id="feed-host-title">{{ t('landing.feed.hostName') }}</h3><p>{{ t('landing.together.host') }}</p></div>
        </div>
        <TravelerRating class="feed-reputation" :rating="{ average: 4.8, count: 24 }" />
        <div class="feed-reviews">
          <h4>{{ t('landing.feed.reviews') }}</h4>
          <figure><figcaption>{{ t('landing.together.applicant') }}</figcaption><blockquote>{{ t('landing.feed.annaReview') }}</blockquote></figure>
          <figure><figcaption>{{ t('landing.feed.mishaName') }}</figcaption><blockquote>{{ t('landing.feed.mishaReview') }}</blockquote></figure>
        </div>
      </template>
    </dialog>
  </section>
</template>

<style scoped src="./landing-feed.css"></style>
