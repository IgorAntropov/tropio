<script setup lang="ts">
import {
  PhArrowLeft,
  PhUsersThree,
} from '@phosphor-icons/vue';
import { UiBackLink } from '@fsd/shared/ui/kit';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page';
import FeedPeopleDirectory from './FeedPeopleDirectory.vue';
import './feed-motion.css';

const { t } = useI18n();
const route = useRoute();
const feed = computed(() => route.query.audience === 'world' ? '/feed?audience=world' : '/feed');
</script>

<template>
  <WorkspacePage class="feed-workspace">
    <section :aria-label="t('feedPeople.title')" class="feed-people-page feed-appear">
      <header>
        <UiBackLink :to="feed"><PhArrowLeft aria-hidden="true" />{{ t('feedPeople.back') }}</UiBackLink>
        <NuxtLink class="tk-button" :to="{ path: '/profile', query: { section: 'friends', tab: 'incoming' } }">
          <PhUsersThree aria-hidden="true" />{{ t('feedPeople.requests') }}
        </NuxtLink>
      </header>
      <FeedPeopleDirectory />
    </section>
  </WorkspacePage>
</template>

<style scoped>
.feed-people-page { display: grid; gap: var(--tk-space-3); max-inline-size: 48rem; margin: var(--tk-space-5) auto; padding: var(--tk-space-4); border: 1px solid var(--tk-line); border-radius: var(--tk-radius-panel); background: var(--tk-surface); }
.feed-people-page > header { display: flex; align-items: center; justify-content: space-between; gap: var(--tk-space-2); }
.feed-people-page > header > a { text-decoration: none; }
.feed-people-page > header > a:first-child { display: inline-flex; align-items: center; gap: var(--tk-space-2); min-block-size: var(--tk-target); color: var(--tk-accent); font-weight: 650; }
@media (max-width: 53rem) {
  .feed-people-page { margin: var(--tk-space-3) var(--tk-space-3) calc(var(--tk-target) + var(--tk-space-4)); }
}
</style>
