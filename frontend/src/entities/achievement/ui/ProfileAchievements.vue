<script setup lang="ts">
import type {
  AccountOverview,
  PublicProfileOverview,
} from '@fsd/shared/api';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiDialog,
  UiSegmented,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import AchievementArtwork from './AchievementArtwork.vue';
import ProfileTravelerLevel from './ProfileTravelerLevel.vue';

type AchievementGroup = NonNullable<PublicProfileOverview['achievements']>[number];
type Award = AchievementGroup['earned'][number];
type PlaceProgress = NonNullable<AccountOverview['poi_expert_progress' | 'poi_guide_progress' | 'poi_favorite_progress']>;
type PlaceGrade = NonNullable<PlaceProgress['grade']>;
const props = defineProps<{
  overview?: Pick<PublicProfileOverview, 'achievements' | 'level'>;
  visitor?: boolean;
  poiExpertProgress?: NonNullable<AccountOverview['poi_expert_progress']>;
  poiGuideProgress?: NonNullable<AccountOverview['poi_guide_progress']>;
  poiFavoriteProgress?: NonNullable<AccountOverview['poi_favorite_progress']>;
  poiExpert?: NonNullable<PublicProfileOverview['poi_expert']>;
}>();
const { t, n, locale } = useI18n();
const groups = ['travel', 'friends', 'cartography', 'organizing'] as const;
const placeGrades = [1, 2, 3] as const;
const gradeNumbers = { 1: 'I', 2: 'II', 3: 'III' } as const;
const placeDefinitions = {
  poiExpert: { art: 'poi_knower', thresholds: { 1: 3, 2: 10, 3: 25 } },
  poiGuide: { art: 'poi_guide', thresholds: { 1: 5, 2: 20, 3: 50 } },
  poiFavorite: { art: 'poi_favorite', thresholds: { 1: 10, 2: 50, 3: 150 } },
} as const;
type PlaceKind = keyof typeof placeDefinitions;
const selected = ref<string>('travel');
const placeAwards = computed(() => {
  if (props.visitor) {
    return props.poiExpert ? [placeAward('poiExpert', undefined, props.poiExpert.grade)] : [];
  }
  return [
    ...(props.poiExpertProgress ? [placeAward('poiExpert', props.poiExpertProgress)] : []),
    ...(props.poiGuideProgress ? [placeAward('poiGuide', props.poiGuideProgress)] : []),
    ...(props.poiFavoriteProgress ? [placeAward('poiFavorite', props.poiFavoriteProgress)] : []),
  ];
});
const placeTiles = computed(() => placeAwards.value.filter(award => award.grade || award.snapshot));
const hasPlaces = computed(() => placeAwards.value.length > 0);

function latestCalculation(date: string) {
  const timestamp = new Date(date);
  if (Number.isNaN(timestamp.getTime())) {
    return undefined;
  }
  return new Intl.DateTimeFormat(locale.value, {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(timestamp);
}

function placeAward(kind: PlaceKind, progress?: PlaceProgress, publicGrade?: PlaceGrade) {
  const definition = placeDefinitions[kind];
  const snapshot = progress?.progress != null ? progress : undefined;
  const grade = publicGrade ?? snapshot?.grade;
  const prefix = 'profileOverview.' + kind;
  const gradeLabel = grade
    ? t('profileOverview.placeAward.grade', { grade: gradeNumbers[grade] })
    : t('profileOverview.placeAward.locked');
  const nextThreshold = snapshot?.next_threshold;
  const nextGrade = placeGrades.find(grade => definition.thresholds[grade] === nextThreshold);
  return {
    kind,
    art: definition.art,
    prefix,
    name: t(prefix + '.title'),
    grade,
    gradeLabel,
    currentThreshold: definition.thresholds[grade ?? 1],
    nextThreshold,
    nextGrade,
    snapshot,
    state: progress?.state,
    calculatedAt: snapshot?.state === 'stale' ? latestCalculation(snapshot.calculated_at) : undefined,
  };
}
const options = computed(() => {
  const legacy = props.overview ? props.overview.achievements?.map(item => item.group) ?? [] : groups;
  return [...legacy, ...(hasPlaces.value ? ['places'] : [])].map(value => ({ value, label: t('profileOverview.groups.' + value) }));
});
const earnedCounts = computed(() => {
  const counts = new Map<string, string>(props.overview?.achievements?.map(item => [item.group, n(item.earned.length)]));
  if (placeTiles.value.length) {
    counts.set('places', n(placeTiles.value.filter(award => award.grade).length));
  }
  return counts;
});
const group = computed(() => props.overview?.achievements?.find(item => item.group === selected.value));
const level = computed(() => props.overview?.level);
const showGroups = computed(() => Boolean(options.value.length));
const noAwards = computed(() => props.overview?.achievements?.every(item => !item.earned.length));
const emptyLabel = computed(() => {
  if (!noAwards.value) {
    return 'profileOverview.noGroupAwards';
  }
  return props.visitor ? 'profileOverview.noPublicAwards' : 'profileOverview.noAwards';
});

const dialogOpen = ref(false);
const album = useTemplateRef('album');
const chosen = ref<{ group: AchievementGroup['group']; code: Award['code'] } | { group: 'places'; kind: PlaceKind }>();
const activePlace = computed(() => {
  const selection = chosen.value;
  if (selection?.group === 'places' && selected.value === 'places') {
    return placeTiles.value.find(award => award.kind === selection.kind);
  }
  return undefined;
});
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

watch(options, (available) => {
  if (available.some(item => item.value === selected.value)) {
    return;
  }
  const restoreFocus = import.meta.client && !dialogOpen.value && album.value?.contains(document.activeElement);
  selected.value = available[0]?.value ?? 'travel';
  if (restoreFocus) {
    void nextTick(() => selectedCategoryFocusTarget()?.focus({ preventScroll: true }));
  }
}, { immediate: true });

watch([activeAward, activePlace], ([award, place]) => {
  if (!award && !place) {
    dialogOpen.value = false;
  }
});

watch(placeTiles, (tiles) => {
  if (import.meta.client && hasPlaces.value && !dialogOpen.value) {
    const focused = document.activeElement?.getAttribute('data-place-award');
    if (focused && album.value?.contains(document.activeElement) && !tiles.some(award => award.kind === focused)) {
      void nextTick(() => selectedCategoryFocusTarget()?.focus({ preventScroll: true }));
    }
  }
});

function openAward(event: MouseEvent, award: Award, currentGroup: AchievementGroup['group']) {
  opener = event.currentTarget as HTMLButtonElement;
  chosen.value = { group: currentGroup, code: award.code };
  dialogOpen.value = true;
}

function openPlaceAward(event: MouseEvent, kind: PlaceKind) {
  opener = event.currentTarget as HTMLButtonElement;
  chosen.value = { group: 'places', kind };
  dialogOpen.value = true;
}

function selectedCategoryFocusTarget() {
  return album.value?.querySelector<HTMLInputElement>('.profile-achievement-tabs input:checked') ?? album.value;
}

function closeAward() {
  chosen.value = undefined;
  const target = opener?.isConnected ? opener : selectedCategoryFocusTarget();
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
      :class="{ 'profile-achievement-tabs-with-places': hasPlaces }"
      :label="t('profileOverview.achievementGroups')"
      :options="options"
    >
      <template #suffix="{ value }">
        <span v-if="earnedCounts.has(value)" class="profile-achievement-count">
          <span class="tk-sr-only">{{ t('profileOverview.earned') + ' ' }}</span>{{ earnedCounts.get(value) }}
        </span>
        <UiSkeleton v-else-if="!overview" class="profile-count-skeleton" />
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
    <template v-else-if="selected === 'places' && hasPlaces">
      <template v-for="award in placeAwards" :key="award.kind">
        <div v-if="award.state && award.state !== 'current'" class="profile-place-status">
          <strong v-if="placeAwards.length > 1">{{ award.name }}</strong>
          <UiStatus v-if="award.state === 'stale'" tone="pending">{{ t('profileOverview.placeAward.refreshing') }}</UiStatus>
          <UiStatus v-else-if="award.state === 'pending'" tone="pending">{{ t('profileOverview.placeAward.pending') }}</UiStatus>
          <UiStatus v-else tone="warning">{{ t('profileOverview.placeAward.unavailable') }}</UiStatus>
          <small v-if="award.calculatedAt">{{ t('profileOverview.placeAward.lastCalculated', { date: award.calculatedAt }) }}</small>
        </div>
      </template>
      <div v-if="placeTiles.length" class="profile-album profile-place-album">
        <button
          v-for="award in placeTiles"
          :key="award.kind"
          class="profile-album-award profile-place-award"
          :class="{ 'profile-album-award-locked': !award.grade }"
          :data-place-award="award.kind"
          type="button"
          @click="openPlaceAward($event, award.kind)"
        >
          <AchievementArtwork :code="award.art" sizes="(max-width: 800px) 50vw, 144px" />
          <strong>{{ award.name }}</strong>
          <span>{{ award.gradeLabel }}</span>
        </button>
      </div>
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
      :subtitle="activePlace ? activePlace.gradeLabel : activeAward ? t(activeAward.earned ? 'profileOverview.earned' : 'profileOverview.nextGrade') : undefined"
      :title="activePlace ? activePlace.name : activeAward ? t('profileOverview.grades.' + activeAward.award.code) : t('profileOverview.achievements')"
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
      <template v-else-if="activePlace">
        <div class="profile-award-detail">
          <AchievementArtwork :code="activePlace.art" sizes="108px" />
          <p>{{ t(activePlace.prefix + '.criteria', { count: n(activePlace.currentThreshold) }) }}</p>
        </div>
        <div v-if="activePlace.snapshot" class="profile-award-progress">
          <UiStatus v-if="activePlace.state === 'stale'" tone="pending">{{ t('profileOverview.placeAward.refreshing') }}</UiStatus>
          <template v-if="activePlace.nextThreshold && activePlace.nextGrade">
            <strong>{{ t(activePlace.grade ? 'profileOverview.placeAward.nextGrade' : 'profileOverview.placeAward.grade', { grade: gradeNumbers[activePlace.nextGrade] }) }}</strong>
            <progress :aria-label="t(activePlace.prefix + '.progressLabel')" :max="activePlace.nextThreshold" :value="activePlace.snapshot.progress" />
            <p class="profile-award-progress-count">{{ t(activePlace.prefix + '.progressCount', { current: n(activePlace.snapshot.progress), total: n(activePlace.nextThreshold) }) }}</p>
          </template>
          <p v-else class="profile-award-progress-count">{{ t(activePlace.prefix + '.creditedCount', { count: n(activePlace.snapshot.progress) }) }}</p>
          <small v-if="activePlace.calculatedAt">{{ t('profileOverview.placeAward.lastCalculated', { date: activePlace.calculatedAt }) }}</small>
        </div>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.profile-achievements { display: flex; flex-direction: column; gap: var(--tk-space-4); min-inline-size: 0; container-type: inline-size; }
.profile-achievements-title { margin: 0; font-size: var(--tk-text-lg); }
.profile-achievement-tabs { display: grid; grid-auto-columns: minmax(0, 1fr); grid-auto-flow: column; }
.profile-achievement-tabs :deep(.tk-segment > span) { display: flex; justify-content: center; align-items: center; gap: .375rem; min-width: 0; padding-inline: .35rem; font-size: var(--tk-text-sm); text-align: center; overflow-wrap: anywhere; }
.profile-achievement-count, .profile-count-skeleton { flex: none; min-inline-size: 1.4rem; block-size: 1.4rem; border-radius: 100vmax; }
.profile-achievement-count { display: inline-grid; place-items: center; padding-inline: .25rem; background: color-mix(in srgb, currentColor 12%, transparent); font-size: .75rem; font-variant-numeric: tabular-nums; }
.profile-album { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 7rem), 1fr)); gap: var(--tk-space-3); margin: 0; padding: 0; list-style: none; }
.profile-album-award, .profile-album-skeleton { box-sizing: border-box; inline-size: 100%; block-size: auto; aspect-ratio: 1; border-radius: var(--tk-radius); }
.profile-album-award { display: grid; place-items: center; padding: var(--tk-space-2); border: 1px solid transparent; background: color-mix(in srgb, var(--tk-surface) 92%, var(--tk-brand-orange)); cursor: pointer; }
.profile-album-award:hover { border-color: var(--tk-field-line); }
.profile-album-award:focus-visible { outline: 2px solid var(--tk-focus); outline-offset: 3px; }
.profile-album-award-locked { border-color: var(--tk-line); border-style: dashed; background: var(--tk-surface); }
.profile-album-award-locked :deep(img) { filter: grayscale(.85); opacity: .65; }
.profile-place-album { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.profile-place-status { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-2) var(--tk-space-3); }
.profile-place-status strong { font-size: var(--tk-text-sm); }
.profile-place-status small, .profile-award-progress small { color: var(--tk-muted); }
.profile-place-award { align-content: center; gap: var(--tk-space-1); max-block-size: none; aspect-ratio: auto; padding-block-end: var(--tk-space-3); overflow-wrap: anywhere; }
.profile-place-award :deep(img) { max-inline-size: 9rem; }
.profile-place-award strong { color: var(--tk-ink); font-size: var(--tk-text-sm); text-wrap: balance; }
.profile-place-award span { color: var(--tk-muted); font-size: var(--tk-text-sm); }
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
  .profile-achievement-tabs :deep(.tk-segment > span) { gap: .25rem; padding-inline: .25rem; font-size: clamp(.75rem, 4cqi, var(--tk-text-sm)); }
  .profile-achievement-tabs :deep(.tk-segment:last-of-type:nth-of-type(odd)) { grid-column: 1 / -1; }
}
@container (32rem < width <= 38rem) {
  .profile-achievement-tabs-with-places { grid-auto-flow: row; grid-template-columns: repeat(3, minmax(0, 1fr)); border-radius: var(--tk-radius-panel); }
}
@container (max-width: 27rem) {
  .profile-place-album { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .profile-place-award { padding-inline: var(--tk-space-1); }
}
@media (min-width: 801px) {
  .profile-album-award, .profile-album-skeleton { max-block-size: 11rem; }
  .profile-album-award :deep(img) { max-inline-size: 10rem; }
  .profile-place-award { max-block-size: none; }
  .profile-place-award :deep(img) { max-inline-size: 9rem; }
  @container (27rem < width <= 38rem) {
    .profile-place-album:has(> :nth-child(3):last-child) { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  }
}
@media (max-width: 800px) {
  .profile-album { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
