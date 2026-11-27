<script setup lang="ts">
import { AchievementArtwork } from '@fsd/entities/achievement';
import type { FeedPublication } from '@fsd/shared/api';

const props = defineProps<{
  progress: Extract<FeedPublication, { kind: 'progress' }>['progress'];
  heading: string;
  eager?: boolean;
}>();
const { t, locale } = useI18n();

const rows = computed(() => {
  const progress = props.progress;
  if ('group' in progress) {
    return [{
      kind: 'achievement',
      code: progress.achievement,
      title: t('profileOverview.grades.' + progress.achievement),
      reason: t('profileOverview.criteria.' + progress.group, { count: new Intl.NumberFormat(locale.value).format(progress.threshold) }),
    }];
  }
  const { achievement, level, completed } = progress;
  const plural = new Intl.PluralRules(locale.value).select(completed);
  const count = new Intl.NumberFormat(locale.value).format(completed);
  const trips = t('workspace.feed.progress.completed.' + plural, { count });
  const items = [];
  if (achievement) {
    items.push({
      kind: 'achievement',
      code: achievement,
      title: t('profileOverview.grades.' + achievement),
      reason: achievement === 'first_trip'
        ? t('workspace.feed.progress.firstTrip')
        : t('workspace.feed.progress.achievementReason', { trips }),
    });
  }
  if (level) {
    items.push({
      kind: 'level',
      code: level,
      title: t('profileOverview.levels.' + level),
      reason: t('workspace.feed.progress.levelReason', { trips }),
    });
  }
  return items;
});
</script>

<template>
  <div class="feed-progress">
    <div class="feed-progress-items" :class="{ 'feed-progress-pair': rows.length > 1 }">
      <div
        v-for="row in rows"
        :key="row.kind"
        class="feed-progress-item"
        :data-kind="row.kind"
      >
        <div class="feed-progress-illustration">
          <AchievementArtwork :code="row.code" :eager="eager" sizes="(max-width: 640px) 50vw, 360px" />
        </div>
        <div class="feed-progress-copy">
          <h2 :id="heading + '-' + row.kind">{{ row.title }}</h2>
          <p>{{ row.reason }}</p>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.feed-progress { container-type: inline-size; }
.feed-progress-items { display: grid; gap: var(--tk-space-4); }
.feed-progress-item { display: grid; align-content: start; gap: var(--tk-space-3); min-inline-size: 0; }
.feed-progress-illustration { position: relative; aspect-ratio: 2 / 1; border-radius: var(--tk-radius); background: color-mix(in srgb, var(--tk-brand-orange) 9%, var(--tk-surface)); }
.feed-progress-item[data-kind="level"] .feed-progress-illustration { background: color-mix(in srgb, var(--tk-selected) 75%, var(--tk-surface)); }
.feed-progress-illustration img { position: absolute; inset: 0; block-size: 100%; inline-size: 100%; padding: var(--tk-space-2) var(--tk-space-4); }
.feed-progress-copy { display: grid; gap: var(--tk-space-1); overflow-wrap: anywhere; }
.feed-progress-copy h2 { margin: 0; color: var(--tk-ink); font-size: clamp(var(--tk-text-lg), 3.55cqi, 1.625rem); font-weight: 700; line-height: 1.18; letter-spacing: -.02em; }
.feed-progress-copy p { margin: 0; color: var(--tk-muted); font-size: var(--tk-text-sm); line-height: 1.45; }
@container (min-width: 32rem) {
  .feed-progress-pair { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .feed-progress-pair h2 { font-size: var(--tk-text-lg); }
}
</style>
