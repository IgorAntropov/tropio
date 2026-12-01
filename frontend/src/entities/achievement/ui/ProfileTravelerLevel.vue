<script setup lang="ts">
import type { PublicProfileOverview } from '@fsd/shared/api';
import { UiSkeleton } from '@fsd/shared/ui/kit';
import AchievementArtwork from './AchievementArtwork.vue';

type Level = NonNullable<PublicProfileOverview['level']>;
const props = defineProps<{ level?: Level }>();
const { t, n, locale } = useI18n();
const nextCodes: Record<Level['code'], Level['code'] | null> = {
  novice: 'seeker',
  seeker: 'traveler',
  traveler: 'seasoned',
  seasoned: 'pro',
  pro: 'expert',
  expert: null,
};
const next = computed(() => {
  const level = props.level;
  if (!level || level.next_at === null) {
    return undefined;
  }
  const code = nextCodes[level.code];
  return code ? { code, threshold: level.next_at } : undefined;
});
const stages = computed(() => {
  const current = { code: props.level?.code, label: 'profileOverview.currentLevel' };
  const upcoming = { code: next.value?.code, label: 'profileOverview.nextLevel' };
  return !props.level || next.value ? [current, upcoming] : [current];
});
const remainingLabel = computed(() => {
  if (!props.level || !next.value) {
    return '';
  }
  const count = Math.max(0, next.value.threshold - props.level.completed);
  return t('profileOverview.toNextLevel.' + new Intl.PluralRules(locale.value).select(count), { count: n(count) });
});
</script>

<template>
  <div :aria-busy="!level || undefined" class="profile-level">
    <h2 class="profile-level-heading">{{ t('profileOverview.level') }}</h2>
    <div class="profile-level-stages" :class="{ 'profile-level-stages-single': stages.length === 1 }">
      <template v-for="({ code, label }, index) in stages" :key="label">
        <span v-if="index" aria-hidden="true" class="profile-level-arrow">→</span>
        <div class="profile-level-stage" :class="{ 'profile-level-stage-next': index }">
          <AchievementArtwork
            v-if="code"
            class="profile-level-art"
            :code="code"
            sizes="112px"
          />
          <UiSkeleton v-else class="profile-level-art" />
          <div class="profile-level-name">
            <span>{{ t(label) }}</span>
            <strong v-if="code">{{ t('profileOverview.levels.' + code) }}</strong>
            <UiSkeleton v-else class="profile-level-name-skeleton" />
          </div>
        </div>
      </template>
    </div>
    <div v-if="level && next" class="profile-level-progress">
      <p>{{ remainingLabel }}</p>
      <span>{{ t('profileOverview.progressCount', { current: n(level.completed), total: n(next.threshold) }) }}</span>
      <progress :aria-label="t('profileOverview.levelProgress')" :max="next.threshold" :value="level.completed" />
    </div>
    <p v-else-if="level" class="profile-level-max">{{ t('profileOverview.maxLevel') }}</p>
    <div v-else aria-hidden="true" class="profile-level-progress">
      <UiSkeleton class="profile-level-condition-skeleton" />
      <UiSkeleton class="profile-level-count-skeleton" />
      <UiSkeleton class="profile-level-track-skeleton" />
    </div>
  </div>
</template>

<style scoped>
.profile-level { --level-paper: color-mix(in srgb, var(--tk-surface) 92%, var(--tk-brand-orange)); display: grid; gap: var(--tk-space-3); padding: var(--tk-space-4); border: 1px solid var(--tk-line); border-radius: var(--tk-radius-panel); background: var(--tk-surface); container-type: inline-size; }
.profile-level-heading { margin: 0; font-size: var(--tk-text-md); }
.profile-level-stages { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: stretch; gap: var(--tk-space-2); }
.profile-level-stages-single { grid-template-columns: minmax(0, 1fr); }
.profile-level-stage { display: grid; justify-items: center; align-content: center; gap: var(--tk-space-1); min-inline-size: 0; padding: var(--tk-space-3); border-radius: var(--tk-radius); background: var(--level-paper); text-align: center; }
.profile-level-stage-next { background: var(--tk-selected); }
.profile-level-stages-single .profile-level-stage { grid-template-columns: auto minmax(0, 1fr); align-items: center; justify-items: start; gap: var(--tk-space-3); text-align: start; }
.profile-level-art { inline-size: min(100%, 7rem); block-size: auto; aspect-ratio: 1; }
.profile-level-name { display: grid; gap: 2px; min-inline-size: 0; overflow-wrap: anywhere; }
.profile-level-name span, .profile-level-progress p, .profile-level-max { color: var(--tk-muted); font-size: var(--tk-text-sm); }
.profile-level-name strong { color: var(--tk-accent); font-size: var(--tk-text-md); }
.profile-level-arrow { align-self: center; color: var(--tk-accent); font-size: 1.15rem; line-height: 1; }
.profile-level-progress { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: var(--tk-space-2); }
.profile-level-progress p, .profile-level-max { margin: 0; }
.profile-level-progress span { color: var(--tk-accent); font-size: var(--tk-text-sm); font-variant-numeric: tabular-nums; }
.profile-level-progress progress, .profile-level-track-skeleton { grid-column: 1 / -1; block-size: .375rem; }
.profile-level-progress progress { display: block; inline-size: 100%; overflow: hidden; border: 0; border-radius: 999px; background: var(--tk-line); appearance: none; }
.profile-level-progress progress::-webkit-progress-bar { background: var(--tk-line); }
.profile-level-progress progress::-webkit-progress-value { border-radius: inherit; background: var(--tk-accent); }
.profile-level-progress progress::-moz-progress-bar { border-radius: inherit; background: var(--tk-accent); }
.profile-level-name-skeleton { inline-size: 5.2rem; }
.profile-level-condition-skeleton { inline-size: min(100%, 16rem); }
.profile-level-count-skeleton { inline-size: 3rem; }
@container (min-width: 35rem) {
  .profile-level-stage { grid-template-columns: 7rem minmax(0, 1fr); align-items: center; justify-items: start; gap: var(--tk-space-3); text-align: start; }
}
@container (max-width: 25rem) {
  .profile-level-stages { grid-template-columns: minmax(0, 1fr); gap: var(--tk-space-1); }
  .profile-level-stage { grid-template-columns: 5rem minmax(0, 1fr); align-items: center; justify-items: start; gap: var(--tk-space-3); text-align: start; }
  .profile-level-arrow { justify-self: center; rotate: 90deg; }
}
</style>
