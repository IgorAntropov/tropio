<script setup lang="ts">
import type { PublicProfileOverview } from '@fsd/shared/api';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiDialog,
  UiSegmented,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import AchievementArtwork from './AchievementArtwork.vue';
import ProfileTravelerLevel from './ProfileTravelerLevel.vue';

type AchievementGroup = NonNullable<PublicProfileOverview['achievements']>[number];
type Award = AchievementGroup['earned'][number];
const props = defineProps<{ overview?: Pick<PublicProfileOverview, 'achievements' | 'level'>; visitor?: boolean }>();
const { t, n } = useI18n();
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
const showGroups = computed(() => !props.overview || Boolean(props.overview.achievements?.length));
const noAwards = computed(() => props.overview?.achievements?.every(item => !item.earned.length));
const emptyLabel = computed(() => {
  if (!noAwards.value) {
    return 'profileOverview.noGroupAwards';
  }
  return props.visitor ? 'profileOverview.noPublicAwards' : 'profileOverview.noAwards';
});

const dialogOpen = ref(false);
const album = useTemplateRef('album');
const chosen = ref<{ group: AchievementGroup['group']; code: Award['code'] }>();
const activeAward = computed(() => {
  const current = group.value;
  const selection = chosen.value;
  if (!current || selection?.group !== current.group) {
    return undefined;
  }
  const earned = current.earned.find(award => award.code === selection.code);
  if (earned) {
    return { award: earned, earned: true, group: current };
  }
  if (current.next?.code === selection.code) {
    return { award: current.next, earned: false, group: current };
  }
  return undefined;
});
let opener: HTMLButtonElement | undefined;

watch(activeAward, (value) => {
  if (!value) {
    dialogOpen.value = false;
  }
});

function openAward(event: MouseEvent, award: Award, currentGroup: AchievementGroup['group']) {
  opener = event.currentTarget as HTMLButtonElement;
  chosen.value = { group: currentGroup, code: award.code };
  dialogOpen.value = true;
}

function closeAward() {
  chosen.value = undefined;
  const target = opener?.isConnected
    ? opener
    : album.value?.querySelector<HTMLInputElement>('.profile-achievement-tabs input:checked') ?? album.value;
  target?.focus({ preventScroll: true });
  opener = undefined;
}
</script>

<template>
  <section
    ref="album"
    :aria-label="t('profileOverview.achievements')"
    class="profile-achievements"
    tabindex="-1"
  >
    <ProfileTravelerLevel v-if="!overview || level" :level="level ?? undefined" />
    <h2 v-if="showGroups" class="profile-achievements-title">{{ t('profileOverview.achievements') }}</h2>
    <UiSegmented
      v-if="showGroups"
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
    <template v-if="group">
      <ul v-if="group.earned.length" class="profile-album">
        <li v-for="grade in group.earned" :key="grade.code">
          <button
            :aria-label="t('profileOverview.openAward', { name: t('profileOverview.grades.' + grade.code) })"
            class="profile-album-award"
            :title="t('profileOverview.grades.' + grade.code)"
            type="button"
            @click="openAward($event, grade, group.group)"
          >
            <AchievementArtwork :code="grade.code" sizes="(max-width: 800px) 50vw, 160px" />
          </button>
        </li>
      </ul>
      <div v-else-if="group.next" class="profile-album">
        <button
          :aria-label="t('profileOverview.openAwardCondition', { name: t('profileOverview.grades.' + group.next.code) })"
          class="profile-album-award profile-album-award-locked"
          :title="t('profileOverview.grades.' + group.next.code)"
          type="button"
          @click="openAward($event, group.next, group.group)"
        >
          <AchievementArtwork :code="group.next.code" sizes="(max-width: 800px) 50vw, 160px" />
        </button>
      </div>
      <UiEmptyState
        v-else
        class="profile-empty-awards"
        :description="t(emptyLabel)"
        illustration="achievements"
        role="status"
        size="compact"
      />
    </template>
    <div
      v-else-if="!overview"
      :aria-label="t('identity.loading')"
      class="profile-album"
      role="status"
    ><UiSkeleton class="profile-album-skeleton" /></div>
    <UiDialog
      v-model="dialogOpen"
      layout="compact"
      size="small"
      :subtitle="activeAward ? t(activeAward.earned ? 'profileOverview.earned' : 'profileOverview.nextGrade') : undefined"
      :title="activeAward ? t('profileOverview.grades.' + activeAward.award.code) : t('profileOverview.achievements')"
      @closed="closeAward"
      @keydown.esc.stop
    >
      <template v-if="activeAward">
        <div class="profile-award-detail">
          <AchievementArtwork :code="activeAward.award.code" sizes="108px" />
          <p>{{ t('profileOverview.criteria.' + activeAward.group.group, { count: n(activeAward.award.threshold) }) }}</p>
        </div>
        <div v-if="activeAward.group.next" class="profile-award-progress">
          <template v-if="activeAward.earned">
            <div class="profile-award-next">
              <AchievementArtwork :code="activeAward.group.next.code" sizes="48px" />
              <div>
                <small>{{ t('profileOverview.nextGrade') }}</small>
                <strong>{{ t('profileOverview.grades.' + activeAward.group.next.code) }}</strong>
              </div>
            </div>
            <p>{{ t('profileOverview.criteria.' + activeAward.group.group, { count: n(activeAward.group.next.threshold) }) }}</p>
          </template>
          <progress
            :aria-label="t('profileOverview.grades.' + activeAward.group.next.code)"
            :max="activeAward.group.next.threshold"
            :value="activeAward.group.progress"
          />
          <p class="profile-award-progress-count">{{ t('profileOverview.progressCount', { current: n(activeAward.group.progress), total: n(activeAward.group.next.threshold) }) }}</p>
        </div>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.profile-achievements { display: flex; flex-direction: column; gap: var(--tk-space-4); min-inline-size: 0; container-type: inline-size; }
.profile-achievements-title { margin: 0; font-size: var(--tk-text-lg); }
.profile-achievement-tabs { display: grid; grid-auto-columns: minmax(0, 1fr); grid-auto-flow: column; }
.profile-achievement-tabs :deep(.tk-segment > span) { display: flex; justify-content: center; align-items: center; gap: .375rem; min-width: 0; padding-inline: .35rem; font-size: var(--tk-text-sm); }
.profile-achievement-count, .profile-count-skeleton { flex: none; min-inline-size: 1.4rem; block-size: 1.4rem; border-radius: 100vmax; }
.profile-achievement-count { display: inline-grid; place-items: center; padding-inline: .25rem; background: color-mix(in srgb, currentColor 12%, transparent); font-size: .75rem; font-variant-numeric: tabular-nums; }
.profile-album { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 7rem), 1fr)); gap: var(--tk-space-3); margin: 0; padding: 0; list-style: none; }
.profile-album-award, .profile-album-skeleton { box-sizing: border-box; inline-size: 100%; block-size: auto; aspect-ratio: 1; border-radius: var(--tk-radius); }
.profile-album-award { display: grid; place-items: center; padding: var(--tk-space-2); border: 1px solid transparent; background: color-mix(in srgb, var(--tk-surface) 92%, var(--tk-brand-orange)); cursor: pointer; }
.profile-album-award:hover { border-color: var(--tk-field-line); }
.profile-album-award:focus-visible { outline: 2px solid var(--tk-focus); outline-offset: 3px; }
.profile-album-award-locked { border-color: var(--tk-line); border-style: dashed; background: var(--tk-surface); }
.profile-album-award-locked :deep(img) { filter: grayscale(.85); opacity: .65; }
.profile-empty-awards { border: 1px dashed var(--tk-line); border-radius: var(--tk-radius); }
.profile-award-detail { display: grid; grid-template-columns: minmax(4rem, 6.75rem) minmax(0, 1fr); align-items: center; gap: var(--tk-space-3); }
.profile-award-detail p, .profile-award-progress p { margin: 0; font-size: var(--tk-text-sm); }
.profile-award-progress { display: grid; gap: var(--tk-space-2); margin-block-start: var(--tk-space-3); padding: var(--tk-space-3); border-radius: var(--tk-radius); background: var(--tk-selected); }
.profile-award-next { display: grid; grid-template-columns: 3rem minmax(0, 1fr); align-items: center; gap: var(--tk-space-2); }
.profile-award-next > div { display: grid; gap: 2px; min-inline-size: 0; overflow-wrap: anywhere; }
.profile-award-next small, .profile-award-progress-count { color: var(--tk-muted); }
.profile-award-next strong { color: var(--tk-accent); }
.profile-award-progress-count { font-variant-numeric: tabular-nums; }
.profile-award-progress progress { display: block; inline-size: 100%; block-size: .375rem; overflow: hidden; border: 0; border-radius: 999px; background: var(--tk-line); appearance: none; }
.profile-award-progress progress::-webkit-progress-bar { background: var(--tk-line); }
.profile-award-progress progress::-webkit-progress-value { border-radius: inherit; background: var(--tk-accent); }
.profile-award-progress progress::-moz-progress-bar { border-radius: inherit; background: var(--tk-accent); }
@container (max-width: 32rem) {
  .profile-achievement-tabs { grid-auto-flow: row; grid-template-columns: repeat(2, minmax(0, 1fr)); border-radius: var(--tk-radius-panel); }
  .profile-achievement-tabs :deep(.tk-segment:last-of-type:nth-of-type(odd)) { grid-column: 1 / -1; }
}
@media (min-width: 801px) {
  .profile-album-award, .profile-album-skeleton { max-block-size: 11rem; }
  .profile-album-award :deep(img) { max-inline-size: 10rem; }
}
@media (max-width: 800px) {
  .profile-album { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
