<script setup lang="ts">
import { AchievementArtwork } from '@fsd/entities/achievement';
import {
  UiAvatar,
  UiButton,
  UiDialog,
  UiStatus,
} from '@fsd/shared/ui/kit';
import travelerAvatar from './assets/feed-anya.webp';

const { t } = useI18n();
const completed = ref(false);
const ready = ref(false);
const confirmOpen = ref(false);
const detailsOpen = ref(false);
const confirmationButton = useTemplateRef<InstanceType<typeof UiButton>>('confirmationButton');
const result = useTemplateRef('result');
let opener: HTMLButtonElement | undefined;

const firstThreshold = 10;
const nextThreshold = 25;
const tripCount = computed(() => completed.value ? firstThreshold : firstThreshold - 1);
const level = computed(() => t(completed.value ? 'profileOverview.levels.traveler' : 'profileOverview.levels.seeker'));
const award = computed(() => t('profileOverview.grades.on_the_road_1'));
const nextAward = computed(() => t('profileOverview.grades.on_the_road_2'));
const target = computed(() => completed.value ? nextAward.value : award.value);
const threshold = computed(() => completed.value ? nextThreshold : firstThreshold);

onMounted(() => {
  ready.value = true;
});

function show(dialog: 'confirm' | 'details', event: MouseEvent) {
  opener = event.currentTarget as HTMLButtonElement;
  confirmOpen.value = dialog === 'confirm';
  detailsOpen.value = dialog === 'details';
}

function restoreFocus() {
  const target = opener?.isConnected ? opener : result.value;
  target?.focus({ preventScroll: true });
  opener = undefined;
}

function confirmTrip() {
  completed.value = true;
  confirmOpen.value = false;
}

async function restart() {
  completed.value = false;
  await nextTick();
  const button = confirmationButton.value?.$el as HTMLButtonElement | undefined;
  button?.focus({ preventScroll: true });
}
</script>

<template>
  <div class="relief-album">
    <div>
      <header class="relief-album-intro">
        <h2 id="relief-album-title">{{ t('reliefAwards.title') }}</h2>
        <p>{{ t('reliefAwards.intro') }}</p>
      </header>

      <article aria-labelledby="relief-album-anna" class="relief-album-profile">
        <header class="relief-album-person">
          <UiAvatar :name="t('landing.together.applicant')" presence="online" :src="travelerAvatar" />
          <div>
            <h3 id="relief-album-anna">{{ t('landing.together.applicant') }}</h3>
            <p>{{ t('reliefAwards.profile') }}</p>
          </div>
        </header>

        <dl class="relief-album-stats">
          <div><dt>{{ t('reliefAwards.completedTrips') }}</dt><dd data-completed-trips>{{ tripCount }}</dd></div>
          <div><dt>{{ t('profileOverview.currentLevel') }}</dt><dd>{{ level }}</dd></div>
        </dl>

        <div class="relief-album-finish">
          <h4>{{ t('landing.assistant.trip') }}</h4>
          <template v-if="completed">
            <div ref="result" tabindex="-1"><UiStatus tone="success">{{ t('tripCompletion.personalConfirmed') }}</UiStatus></div>
            <UiButton variant="ghost" @click="restart">{{ t('reliefAwards.restart') }}</UiButton>
          </template>
          <template v-else>
            <p>{{ t('reliefAwards.finishedTrip') }}</p>
            <UiButton
              ref="confirmationButton"
              :disabled="!ready"
              variant="primary"
              @click="show('confirm', $event)"
            >
              {{ t('tripCompletion.confirmPersonal') }}
            </UiButton>
          </template>
          <span class="tk-sr-only" role="status">{{ completed ? t('reliefAwards.result', { name: award, level }) : '' }}</span>
        </div>
      </article>
    </div>

    <article aria-labelledby="relief-album-award" class="relief-album-award" :data-earned="completed || undefined">
      <div class="relief-album-picture">
        <AchievementArtwork assets-directory="landing/relief" code="on_the_road_1" sizes="(max-width: 730px) 255px, 322px" />
      </div>
      <div class="relief-album-award-info">
        <div class="relief-album-award-heading">
          <h3 id="relief-album-award">{{ award }}</h3>
          <UiStatus :tone="completed ? 'success' : 'muted'">
            {{ t(completed ? 'reliefAwards.newAward' : 'profileOverview.nextGrade') }}
          </UiStatus>
        </div>
        <div class="relief-album-award-progress">
          <p>{{ t('reliefAwards.lookingAt', { name: target }) }}</p>
          <span>{{ t('profileOverview.progressCount', { current: tripCount, total: threshold }) }}</span>
        </div>
        <progress
          aria-hidden="true"
          class="relief-album-track"
          :max="threshold"
          :value="tripCount"
        />
        <UiButton :disabled="!ready" variant="secondary" @click="show('details', $event)">
          {{ t('reliefAwards.condition') }}
        </UiButton>
      </div>
    </article>
  </div>

  <a class="relief-album-back tk-text-link" href="#tasks">{{ t('reliefAwards.back') }}</a>

  <UiDialog
    v-model="confirmOpen"
    layout="confirmation"
    :title="t('tripCompletion.personalTitle')"
    @closed="restoreFocus"
  >
    <div class="relief-album-dialog">
      <p>{{ t('tripCompletion.personalHint') }}</p>
      <div class="relief-album-dialog-actions">
        <UiButton @click="confirmOpen = false">{{ t('tripCompletion.cancel') }}</UiButton>
        <UiButton variant="primary" @click="confirmTrip">{{ t('reliefAwards.confirm') }}</UiButton>
      </div>
    </div>
  </UiDialog>

  <UiDialog
    v-model="detailsOpen"
    layout="compact"
    :title="award"
    @closed="restoreFocus"
  >
    <div class="relief-album-dialog">
      <div class="relief-album-dialog-progress">
        <p>{{ t('profileOverview.criteria.travel', { count: firstThreshold }) }}</p>
        <template v-if="!completed">
          <progress
            aria-hidden="true"
            class="relief-album-track"
            :max="firstThreshold"
            :value="tripCount"
          />
          <p>{{ t('profileOverview.progressCount', { current: tripCount, total: firstThreshold }) }}</p>
        </template>
      </div>
      <div v-if="completed" class="relief-album-dialog-progress">
        <h4>{{ nextAward }}</h4>
        <p>{{ t('profileOverview.criteria.travel', { count: nextThreshold }) }}</p>
        <progress
          aria-hidden="true"
          class="relief-album-track"
          :max="nextThreshold"
          :value="tripCount"
        />
        <p>{{ t('profileOverview.progressCount', { current: tripCount, total: nextThreshold }) }}</p>
      </div>
    </div>
  </UiDialog>
</template>

<style scoped src="@fsd/pages/landing/ui/relief-awards.css"></style>
