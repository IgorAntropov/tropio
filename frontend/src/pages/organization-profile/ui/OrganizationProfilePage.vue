<script setup lang="ts">
import { PhArrowLeft } from '@phosphor-icons/vue';
import { AchievementArtwork } from '@fsd/entities/achievement';
import { isResourceId } from '@fsd/shared/api';
import type {
  OrganizationAchievementGrade,
  OrganizationPublicProfile,
} from '@fsd/shared/api';
import { organizationReturnPath } from '@fsd/shared/session';
import {
  UiAvatar,
  UiBackLink,
  UiButton,
  UiDialog,
  UiSegmented,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import { useOrganizationProgress } from '../model/use-organization-progress';

const props = defineProps<{
  id: string;
  profile?: OrganizationPublicProfile;
  publicPending: boolean;
  publicStatus?: number;
  sessionConfirmed: boolean | null;
}>();
const emit = defineEmits<{ retryPublic: [] }>();
const { t, n, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const progress = useOrganizationProgress(toRef(props, 'id'));
const owner = progress.data;
const profile = computed(() => owner.value?.organization ?? props.profile);
const ownerPending = progress.accessPending;
const loadingProfile = computed(() => !profile.value && (props.publicPending || !props.publicStatus || ownerPending.value));
const progressIssue = computed(() => isResourceId(props.id) && (progress.sessionUnavailable.value
  || Boolean(progress.status.value && ![200, 401, 404].includes(progress.status.value))));
const unavailable = computed(() => props.publicStatus === 404 && !progressIssue.value);
const profileError = computed(() => unavailable.value ? t('catalog.profileUnavailable') : t('profileOverview.profileError'));
const previous = ref<string>();

function safeReturn(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\s\p{Cc}]/u.test(value)) {
    return;
  }
  const { pathname, search, hash } = new URL(value, 'https://tropio.invalid');
  if (pathname !== value.split(/[?#]/, 1)[0]) {
    return;
  }
  const path = pathname.replace(/\/$/, '');
  if (path === '/catalog' || (path.startsWith('/catalog/') && isResourceId(path.slice('/catalog/'.length)))) {
    return pathname + search + hash;
  }
  if (props.sessionConfirmed) {
    return organizationReturnPath(value);
  }
}

onMounted(() => {
  watch(() => route.fullPath, () => {
    previous.value = safeReturn(router.options.history.state.back);
  }, { immediate: true });
});
const returnTarget = computed(() => safeReturn(route.query.returnTo) ?? safeReturn(previous.value));
const returnTo = computed(() => returnTarget.value ?? '/catalog');
const showCatalogAction = computed(() => !profile.value && !loadingProfile.value && unavailable.value && !returnTarget.value);
function retry() {
  emit('retryPublic');
  progress.retry();
}

const groups = ['departures', 'participants'] as const;
type Group = typeof groups[number];
const category = ref<string>('departures');
const group = computed<Group>(() => category.value === 'participants' ? 'participants' : 'departures');
const categoryOptions = computed(() => groups.map(value => ({ value, label: t('organizationProfile.groups.' + value) })));
const awards = computed(() => owner.value?.achievements ?? props.profile?.achievements);
const albumPending = computed(() => awards.value == null && (ownerPending.value || !props.publicStatus || props.publicPending));
const groupAwards = computed(() => awards.value?.filter(award => award.group === group.value) ?? []);
const nextAward = computed(() => owner.value?.next[group.value] ?? undefined);
const progressCount = computed(() => owner.value?.counts[group.value] ?? 0);
const displayNext = computed(() => groupAwards.value.length === 0 ? nextAward.value : undefined);
const artworkCodes = new Map([
  ['organization_departures_1', 'first_departure'],
  ['organization_departures_10', 'operator_1'],
  ['organization_departures_50', 'operator_2'],
  ['organization_departures_100', 'operator_3'],
  ['organization_participants_10', 'together_1'],
  ['organization_participants_50', 'together_2'],
  ['organization_participants_200', 'together_3'],
  ['organization_participants_1000', 'together_4'],
]);
const remainingText = computed(() => {
  const next = nextAward.value;
  if (!next) {
    return '';
  }
  if (group.value === 'participants' && !groupAwards.value.length) {
    return t('organizationProfile.participantProgress', { current: n(progressCount.value), total: n(next.threshold) });
  }
  const count = Math.max(0, next.threshold - progressCount.value);
  const plural = new Intl.PluralRules(locale.value).select(count);
  const remaining = t(`organizationProfile.remaining.${group.value}.${plural}`, { count: n(count) });
  return t('organizationProfile.toNext', { remaining, name: awardName(next) });
});

function awardName(award: OrganizationAchievementGrade) {
  const code = artworkCodes.get(award.code);
  return t(code ? 'organizationProfile.awards.' + code : 'organizationProfile.award');
}

function awardCondition(award: OrganizationAchievementGrade) {
  if (award.group === 'participants') {
    return t('organizationProfile.participantCondition', { count: n(award.threshold) });
  }
  if (award.threshold === 1) {
    return t('organizationProfile.firstDepartureCondition');
  }
  return t('organizationProfile.departureCondition', { count: n(award.threshold) });
}

const album = useTemplateRef('album');
const heading = useTemplateRef('heading');
const albumHeadingId = useId();
const progressHeadingId = useId();
const dialogOpen = ref(false);
const selected = ref<{ group: Group; code: string }>();
const activeAward = computed(() => {
  if (selected.value?.group !== group.value) {
    return undefined;
  }
  const code = selected.value.code;
  const received = groupAwards.value.find(award => award.code === code);
  if (received) {
    return { award: received, received: true };
  }
  if (displayNext.value?.code === code) {
    return { award: displayNext.value, received: false };
  }
  return undefined;
});
let opener: HTMLButtonElement | undefined;

watch(activeAward, (value) => {
  if (!value) {
    dialogOpen.value = false;
  }
});

function openAward(event: MouseEvent, award: OrganizationAchievementGrade) {
  opener = event.currentTarget as HTMLButtonElement;
  selected.value = { group: group.value, code: award.code };
  dialogOpen.value = true;
}

function closeAward() {
  selected.value = undefined;
  const target = opener?.isConnected ? opener : album.value?.querySelector<HTMLInputElement>('input:checked') ?? album.value ?? heading.value;
  target?.focus({ preventScroll: true });
  opener = undefined;
}
</script>

<template>
  <div class="organization-profile">
    <UiBackLink v-if="!showCatalogAction" class="organization-profile-back" :to="returnTo">
      <PhArrowLeft aria-hidden="true" />{{ t('organizationProfile.back') }}
    </UiBackLink>

    <article v-if="profile || loadingProfile" class="organization-profile-panel">
      <header v-if="profile" class="organization-profile-header">
        <UiAvatar :name="profile.name" />
        <div class="organization-profile-identity">
          <h1 ref="heading" tabindex="-1">{{ profile.name }}</h1>
          <UiStatus v-if="props.profile?.verified_partner" tone="success">
            {{ t('organizationProfile.verifiedPartner') }}
          </UiStatus>
        </div>
        <NuxtLink
          class="tk-button tk-ui-button organization-profile-trips"
          data-variant="primary"
          :to="{ path: '/catalog', query: { organization_id: profile.id } }"
        >{{ t('profileOverview.trips') }}</NuxtLink>
      </header>
      <div
        v-else
        :aria-label="t('catalog.loadingProfile')"
        class="organization-profile-header"
        role="status"
      >
        <UiSkeleton class="organization-profile-avatar-placeholder" />
        <UiSkeleton class="organization-profile-name-placeholder" />
        <UiSkeleton class="organization-profile-trips organization-profile-trips-placeholder" />
      </div>

      <div class="organization-profile-content" :class="{ 'organization-profile-content--progress': owner || (progressIssue && awards) }">
        <section
          ref="album"
          :aria-busy="loadingProfile || albumPending"
          :aria-labelledby="albumHeadingId"
          tabindex="-1"
        >
          <h2 :id="albumHeadingId">{{ t('profileOverview.achievements') }}</h2>
          <div
            v-if="loadingProfile || albumPending"
            :aria-label="t('organizationProfile.loadingAwards')"
            class="organization-profile-album-loading"
            role="status"
          >
            <UiSkeleton class="organization-profile-tabs-placeholder" />
            <UiSkeleton class="organization-profile-award-placeholder" />
          </div>
          <div v-else-if="awards == null" class="organization-profile-status">
            <p role="status">{{ t('organizationProfile.awardsError') }}</p>
            <UiButton @click="retry">{{ t('catalog.retry') }}</UiButton>
          </div>
          <template v-else>
            <UiSegmented
              v-model="category"
              class="organization-profile-tabs"
              :label="t('organizationProfile.categories')"
              :options="categoryOptions"
              variant="tabs"
            >
              <template #suffix="{ value }">
                <span class="organization-profile-count">
                  <span class="tk-sr-only">{{ t('organizationProfile.received') + ' ' }}</span>{{ n(awards.filter(award => award.group === value).length) }}
                </span>
              </template>
            </UiSegmented>
            <ul v-if="groupAwards.length || displayNext" class="organization-profile-awards">
              <li v-for="award in groupAwards" :key="award.code">
                <button class="organization-profile-award" type="button" @click="openAward($event, award)">
                  <AchievementArtwork :code="artworkCodes.get(award.code) ?? 'partner_reward'" sizes="140px" />
                  <span>{{ awardName(award) }}</span>
                </button>
              </li>
              <li v-if="displayNext">
                <button
                  :aria-label="t('organizationProfile.openCondition', { name: awardName(displayNext) })"
                  class="organization-profile-award organization-profile-award--locked"
                  type="button"
                  @click="openAward($event, displayNext)"
                >
                  <AchievementArtwork :code="artworkCodes.get(displayNext.code) ?? 'partner_reward'" sizes="140px" />
                  <span>{{ awardName(displayNext) }}</span>
                </button>
              </li>
            </ul>
            <p v-else class="organization-profile-status tk-muted">{{ t('organizationProfile.noAwards') }}</p>
          </template>
        </section>

        <aside
          v-if="owner || (progressIssue && awards)"
          :aria-labelledby="progressHeadingId"
          class="organization-profile-progress"
        >
          <h2 :id="progressHeadingId">{{ t('organizationProfile.progress') }}</h2>
          <template v-if="owner">
            <dl class="organization-profile-totals">
              <div v-for="key in groups" :key="key">
                <dt>{{ t('organizationProfile.totals.' + key) }}</dt>
                <dd>{{ n(owner.counts[key]) }}</dd>
              </div>
            </dl>
            <div v-if="nextAward" class="organization-profile-next">
              <div class="organization-profile-next-title">
                <AchievementArtwork :code="artworkCodes.get(nextAward.code) ?? 'partner_reward'" sizes="56px" />
                <div>
                  <p>{{ t('organizationProfile.next') }}</p>
                  <strong>{{ awardName(nextAward) }}</strong>
                </div>
              </div>
              <progress
                :aria-label="t('organizationProfile.progressLabel', { name: awardName(nextAward) })"
                :max="nextAward.threshold"
                :value="progressCount"
              />
              <p class="organization-profile-remaining">{{ remainingText }}</p>
            </div>
            <p v-else class="organization-profile-remaining">{{ t('organizationProfile.allReceived') }}</p>
          </template>
          <div v-else class="organization-profile-status">
            <p role="status">{{ t('organizationProfile.progressError') }}</p>
            <UiButton :loading="progress.pending.value || ownerPending" @click="progress.retry">{{ t('catalog.retry') }}</UiButton>
          </div>
        </aside>
      </div>
    </article>
    <article v-else class="organization-profile-panel organization-profile-unavailable">
      <h1 ref="heading" tabindex="-1">{{ profileError }}</h1>
      <template v-if="unavailable">
        <p class="tk-muted">{{ t('organizationProfile.unavailableHint') }}</p>
        <NuxtLink
          v-if="showCatalogAction"
          class="tk-button tk-ui-button organization-profile-catalog"
          data-size="md"
          data-variant="primary"
          to="/catalog"
        >{{ t('catalog.open') }}</NuxtLink>
      </template>
      <UiButton v-else @click="retry">{{ t('catalog.retry') }}</UiButton>
    </article>
  </div>

  <UiDialog
    v-model="dialogOpen"
    layout="compact"
    :subtitle="activeAward ? t(activeAward.received ? 'organizationProfile.received' : 'organizationProfile.condition') : undefined"
    :title="activeAward ? awardName(activeAward.award) : t('organizationProfile.award')"
    @closed="closeAward"
  >
    <div v-if="activeAward" class="organization-profile-award-details">
      <AchievementArtwork :code="artworkCodes.get(activeAward.award.code) ?? 'partner_reward'" eager sizes="170px" />
      <p>{{ awardCondition(activeAward.award) }}</p>
      <p v-if="owner && nextAward" class="organization-profile-remaining">{{ remainingText }}</p>
    </div>
  </UiDialog>
</template>

<style scoped>
.organization-profile { box-sizing: border-box; inline-size: min(1112px, calc(100% - 64px)); padding-block: 12px 36px; margin-inline: auto; }
.organization-profile-back { display: inline-flex; min-block-size: var(--tk-target); align-items: center; gap: var(--tk-space-2); font-weight: 650; }
.organization-profile-panel { padding: 0 clamp(20px, 4vw, 51px) 34px; border: 1px solid var(--tk-line); background: var(--tk-surface); border-radius: var(--tk-radius-panel); }
.organization-profile :where(h1, h2, p, dl, dd), .organization-profile-award-details p { margin: 0; }
.organization-profile :is(h1, h2) { font-weight: 650; letter-spacing: -.025em; line-height: 1.18; }
.organization-profile h1 { font-size: clamp(27px, 3.2vw, 39px); overflow-wrap: anywhere; }
.organization-profile h2 { font-size: 22px; }
.organization-profile-header { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 17px; padding-block: 23px 26px; border-block-end: 1px solid var(--tk-line); }
.organization-profile-header :deep(.tk-avatar) { --tk-avatar-size: 60px; }
.organization-profile-header :deep(.tk-avatar-image) { background: var(--tk-selected); border-radius: 15px; color: var(--tk-accent); font-size: 20px; font-weight: 700; }
.organization-profile-avatar-placeholder { inline-size: 60px; block-size: 60px; }
.organization-profile-name-placeholder { inline-size: min(100%, 16rem); block-size: 2rem; }
.organization-profile-trips-placeholder { inline-size: 8rem; block-size: var(--tk-target); }
.organization-profile-identity { display: grid; justify-items: start; gap: 5px; min-inline-size: 0; }
.organization-profile-header .organization-profile-trips { justify-content: center; }
.organization-profile-content { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start; gap: 28px; padding-block-start: 26px; }
.organization-profile-content--progress { grid-template-columns: minmax(0, 1fr) minmax(220px, 312px); }
.organization-profile-content section > h2 { margin-block-end: 12px; }
.organization-profile-tabs { inline-size: fit-content; max-inline-size: 100%; }
.organization-profile-tabs :deep(.tk-segment > span) { display: inline-flex; min-block-size: var(--tk-target); align-items: center; gap: 7px; padding-inline: clamp(7px, 2.8vw, 16px); }
.organization-profile-count { color: var(--tk-muted); font-size: var(--tk-text-xs); font-variant-numeric: tabular-nums; font-weight: 500; }
.organization-profile-awards { display: grid; grid-template-columns: repeat(auto-fit, minmax(104px, 171px)); gap: 10px; padding: 0; margin: 15px 0 0; list-style: none; }
.organization-profile-award { display: grid; inline-size: 100%; block-size: 100%; min-block-size: 150px; min-inline-size: 0; grid-template-rows: 1fr auto; align-items: center; justify-items: center; padding: 5px 8px 12px; border: 1px solid transparent; background: transparent; border-radius: var(--tk-radius); color: var(--tk-ink); cursor: pointer; font-family: inherit; text-align: center; }
.organization-profile-award:is(:hover, :focus-visible) { border-color: var(--tk-line); background: var(--tk-canvas); }
.organization-profile-award .achievement-artwork { inline-size: min(100%, 140px); }
.organization-profile-award span { font-size: var(--tk-text-sm); font-weight: 600; line-height: 1.3; }
.organization-profile-award--locked .achievement-artwork { filter: saturate(.55); opacity: .43; }
.organization-profile-status { display: grid; justify-items: start; gap: 12px; padding-block: 24px; }
.organization-profile-album-loading { display: grid; gap: 15px; }
.organization-profile-tabs-placeholder { inline-size: min(240px, 100%); block-size: var(--tk-target); }
.organization-profile-award-placeholder { inline-size: min(150px, 100%); block-size: 124px; }
.organization-profile-progress { padding: 19px 21px; background: var(--tk-canvas); border-radius: var(--tk-radius); }
.organization-profile-progress h2 { font-size: 18px; }
.organization-profile-totals { display: grid; gap: 6px; margin-block-start: 12px; }
.organization-profile-totals div { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.organization-profile-totals dt { color: var(--tk-muted); font-size: var(--tk-text-sm); }
.organization-profile-totals dd { font-variant-numeric: tabular-nums; font-weight: 650; }
.organization-profile-next { padding-block-start: 11px; border-block-start: 1px solid var(--tk-line); margin-block-start: 13px; }
.organization-profile-next-title { display: flex; align-items: center; gap: 8px; }
.organization-profile-next-title .achievement-artwork { inline-size: 56px; flex: none; }
.organization-profile-next-title p { color: var(--tk-muted); font-size: var(--tk-text-xs); }
.organization-profile-next-title strong { font-size: var(--tk-text-sm); font-weight: 620; }
.organization-profile-next progress { display: block; inline-size: 100%; block-size: .45rem; padding: 0; border: 0; margin-block: 8px; accent-color: var(--tk-accent); appearance: none; background: var(--tk-line); border-radius: var(--tk-radius); }
.organization-profile-next progress::-webkit-progress-bar { background: var(--tk-line); border-radius: var(--tk-radius); }
.organization-profile-next progress::-webkit-progress-value { background: var(--tk-accent); border-radius: var(--tk-radius); }
.organization-profile-next progress::-moz-progress-bar { background: var(--tk-accent); border-radius: var(--tk-radius); }
.organization-profile p.organization-profile-remaining { margin-block-start: 7px; }
.organization-profile-remaining { color: var(--tk-muted); font-size: var(--tk-text-sm); }
.organization-profile-award-details { display: grid; justify-items: center; gap: 13px; padding: 8px 4px 14px; text-align: center; }
.organization-profile-award-details .achievement-artwork { inline-size: min(170px, 100%); }
.organization-profile-award-details p { max-inline-size: 29ch; }
.organization-profile-unavailable { display: grid; justify-items: start; gap: var(--tk-space-3); padding-block-start: 26px; }
.organization-profile-catalog { margin-block-start: var(--tk-space-3); }

@media (max-width: 760px) {
  .organization-profile { inline-size: calc(100% - 36px); }
  .organization-profile-panel { padding-inline: 22px; }
  .organization-profile-content--progress { grid-template-columns: minmax(0, 1fr) minmax(210px, 1fr); gap: 19px; }
}

@media (max-width: 600px) {
  .organization-profile { inline-size: calc(100% - 24px); padding-block: 4px 20px; }
  .organization-profile-panel { padding-inline: 16px; padding-block-end: 20px; }
  .organization-profile-header { grid-template-columns: auto minmax(0, 1fr); padding-block: 16px 18px; }
  .organization-profile-header :deep(.tk-avatar) { --tk-avatar-size: 46px; }
  .organization-profile-header :deep(.tk-avatar-image) { font-size: 17px; }
  .organization-profile-avatar-placeholder { inline-size: 46px; block-size: 46px; }
  .organization-profile-trips { inline-size: 100%; grid-column: 1 / -1; }
  .organization-profile-content { grid-template-columns: minmax(0, 1fr); gap: 19px; padding-block-start: 18px; }
  .organization-profile-awards { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .organization-profile-progress { padding: 15px; }
}
</style>
