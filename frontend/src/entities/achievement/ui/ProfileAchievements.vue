<script setup lang="ts">
import type { PublicProfileOverview } from '@fsd/shared/api';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiSegmented,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import AchievementArtwork from './AchievementArtwork.vue';

const props = defineProps<{ overview?: Pick<PublicProfileOverview, 'achievements' | 'level'>; visitor?: boolean }>();
const { t, n, locale } = useI18n();
const groups = ['travel', 'friends', 'cartography', 'organizing'] as const;
const selected = ref<string>('travel');
const options = computed(() => (props.overview?.achievements?.map(item => item.group) ?? groups)
  .map(value => ({ value, label: t('profileOverview.groups.' + value) })));
watch(options, (available) => {
  if (available.length && !available.some(item => item.value === selected.value)) {
    selected.value = available[0]!.value;
  }
}, { immediate: true });
const earnedCounts = computed(() => new Map<string, string>(props.overview?.achievements?.map(item => [item.group, n(item.earned.length)])));
const group = computed(() => props.overview?.achievements?.find(item => item.group === selected.value));
const level = computed(() => props.overview?.level);
const nextLevelLabel = computed(() => {
  if (!level.value?.next_at) {
    return '';
  }
  const remaining = level.value.next_at - level.value.completed;
  return t('profileOverview.toNextLevel.' + new Intl.PluralRules(locale.value).select(remaining), { count: n(remaining) });
});
const noAwards = computed(() => props.overview?.achievements?.every(item => !item.earned.length));
const emptyLabel = computed(() => {
  if (!noAwards.value) {
    return 'profileOverview.noGroupAwards';
  }
  return props.visitor ? 'profileOverview.noPublicAwards' : 'profileOverview.noAwards';
});
</script>

<template>
  <section :aria-label="t('profileOverview.achievements')" class="profile-achievements">
    <div v-if="!overview || level" class="profile-level">
      <div class="profile-level-heading">
        <AchievementArtwork v-if="level" class="profile-award-art" :code="level.code" />
        <UiSkeleton v-else class="profile-award-art" />
        <div>
          <p>{{ t('profileOverview.level') }}</p>
          <strong v-if="level">{{ t('profileOverview.levels.' + level.code) }}</strong>
          <UiSkeleton v-else class="profile-word-skeleton" />
        </div>
      </div>
      <template v-if="level">
        <template v-if="level.next_at !== null">
          <progress :aria-label="t('profileOverview.levelProgress')" :max="level.next_at" :value="level.completed" />
          <small>{{ nextLevelLabel }}</small>
        </template>
        <small v-else>{{ t('profileOverview.maxLevel') }}</small>
      </template>
      <UiSkeleton v-else class="profile-line-skeleton" />
    </div>
    <UiSegmented
      v-if="!overview || overview.achievements?.length"
      v-model="selected"
      class="profile-achievement-tabs"
      :label="t('profileOverview.achievementGroups')"
      :options="options"
    >
      <template #suffix="{ value }">
        <span v-if="earnedCounts.has(value)" class="profile-achievement-count">
          <span class="tk-sr-only">{{ t('profileOverview.earned') + ' ' }}</span>{{ earnedCounts.get(value) }}
        </span>
        <UiSkeleton v-else class="profile-count-skeleton" />
      </template>
    </UiSegmented>
    <div v-if="group" class="profile-awards">
      <ul v-if="group.earned.length" class="profile-earned-list">
        <li v-for="grade in group.earned" :key="grade.code">
          <AchievementArtwork class="profile-award-art" :code="grade.code" />
          <div>
            <small class="profile-earned-caption">{{ t('profileOverview.earned') }}</small>
            <strong>{{ t('profileOverview.grades.' + grade.code) }}</strong>
            <p>{{ t('profileOverview.criteria.' + group.group, { count: n(grade.threshold) }) }}</p>
          </div>
        </li>
      </ul>
      <UiEmptyState
        v-else
        class="profile-empty-awards"
        :description="t(emptyLabel)"
        illustration="achievements"
        role="status"
        size="compact"
      />
      <div v-if="group.next" class="profile-next-grade">
        <small>{{ t('profileOverview.nextGrade') }}</small>
        <div class="profile-grade-heading">
          <div class="profile-grade-name">
            <AchievementArtwork class="profile-award-art profile-award-art-next" :code="group.next.code" />
            <strong>{{ t('profileOverview.grades.' + group.next.code) }}</strong>
          </div>
          <span>{{ n(group.progress) }} / {{ n(group.next.threshold) }}</span>
        </div>
        <progress :aria-label="t('profileOverview.grades.' + group.next.code)" :max="group.next.threshold" :value="group.progress" />
        <p>{{ t('profileOverview.criteria.' + group.group, { count: n(group.next.threshold) }) }}</p>
      </div>
    </div>
    <div
      v-else-if="!overview"
      :aria-label="t('identity.loading')"
      class="profile-awards-loading"
      role="status"
    ><UiSkeleton /><UiSkeleton /></div>
  </section>
</template>

<style scoped>
.profile-achievements { display: flex; flex-direction: column; gap: var(--tk-space-4); min-inline-size: 0; container-type: inline-size; }
.profile-level { display: grid; gap: var(--tk-space-2); padding: var(--tk-space-4); border-radius: var(--tk-radius); background: var(--tk-selected); color: var(--tk-accent); }
.profile-level-heading, .profile-earned-list li { display: flex; align-items: center; gap: var(--tk-space-3); }
.profile-level-heading p { margin: 0 0 .15rem; font-size: var(--tk-text-sm); }
.profile-level-heading strong { font-size: var(--tk-text-lg); }
.profile-award-art { flex: none; inline-size: 3.75rem; aspect-ratio: 1; }
.profile-award-art-next { inline-size: 2.5rem; }
.profile-achievements progress { display: block; inline-size: 100%; block-size: .38rem; overflow: hidden; border: 0; border-radius: 1rem; background: var(--tk-line); appearance: none; }
.profile-achievements progress::-webkit-progress-bar { background: var(--tk-line); }
.profile-achievements progress::-webkit-progress-value { border-radius: inherit; background: var(--tk-accent); }
.profile-achievements progress::-moz-progress-bar { border-radius: inherit; background: var(--tk-accent); }
.profile-level small, .profile-next-grade small, .profile-grade-heading span, .profile-earned-list p, .profile-next-grade p { font-size: var(--tk-text-sm); }
.profile-achievement-tabs { display: grid; grid-auto-columns: minmax(0, 1fr); grid-auto-flow: column; }
.profile-achievement-tabs :deep(.tk-segment > span) { display: flex; justify-content: center; align-items: center; gap: .375rem; min-width: 0; padding-inline: .35rem; font-size: var(--tk-text-sm); }
.profile-achievement-count, .profile-count-skeleton { flex: none; min-inline-size: 1.4rem; block-size: 1.4rem; border-radius: 100vmax; }
.profile-achievement-count { display: inline-grid; place-items: center; padding-inline: .25rem; background: color-mix(in srgb, currentColor 12%, transparent); font-size: .75rem; font-variant-numeric: tabular-nums; }
.profile-awards { display: flex; flex-direction: column; gap: var(--tk-space-4); flex-grow: 1; }
.profile-empty-awards { flex-grow: 1; border: 1px dashed var(--tk-line); border-radius: var(--tk-radius); }
.profile-earned-list { display: grid; gap: var(--tk-space-2); margin: 0; padding: 0; list-style: none; }
.profile-earned-list li { gap: var(--tk-space-4); padding: var(--tk-space-4); border: 1px solid var(--tk-line); border-radius: var(--tk-radius); }
.profile-earned-list li > div { display: grid; gap: .2rem; }
.profile-earned-caption { color: var(--tk-accent); font-size: var(--tk-text-sm); }
.profile-earned-list p, .profile-next-grade p { margin: 0; color: var(--tk-muted); }
.profile-next-grade { display: grid; gap: .4rem; }
.profile-next-grade small { color: var(--tk-muted); }
.profile-grade-heading, .profile-grade-name { display: flex; align-items: center; gap: var(--tk-space-3); }
.profile-grade-heading { justify-content: space-between; }
.profile-grade-name { min-inline-size: 0; overflow-wrap: anywhere; }
.profile-grade-heading span { flex: none; font-variant-numeric: tabular-nums; color: var(--tk-muted); }
.profile-word-skeleton { margin-block: .35rem; inline-size: 6rem; }
.profile-awards-loading { display: grid; gap: var(--tk-space-3); }
.profile-awards-loading > :first-child { block-size: 10rem; }
.profile-awards-loading > :last-child { inline-size: 62%; }
@container (min-width: 30rem) {
  .profile-earned-list { grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); }
}
@container (max-width: 32rem) {
  .profile-achievement-tabs { grid-auto-flow: row; grid-template-columns: repeat(2, minmax(0, 1fr)); border-radius: var(--tk-radius-panel); }
  .profile-achievement-tabs :deep(.tk-segment:last-of-type:nth-of-type(odd)) { grid-column: 1 / -1; }
}
</style>
