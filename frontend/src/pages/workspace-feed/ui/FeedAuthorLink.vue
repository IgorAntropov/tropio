<script setup lang="ts">
import { UiAvatar } from '@fsd/shared/ui/kit';
import type { FeedPublication } from '@fsd/shared/api';

const props = defineProps<{ author: FeedPublication['organizer']; viewerId: string; returnTo: string }>();
const path = computed(() => props.author.id === props.viewerId ? '/profile' : '/organizers/' + props.author.id);
</script>

<template>
  <NuxtLink class="feed-author" :prefetch="false" :to="{ path, query: { returnTo } }">
    <UiAvatar
      aria-hidden="true"
      class="feed-author-avatar"
      :name="author.display_name"
      :presence="author.presence"
      :src="author.avatar?.url"
    />
    <div>
      <strong>{{ author.display_name }}</strong>
      <slot />
    </div>
  </NuxtLink>
</template>

<style scoped>
.feed-author { display: inline-flex; align-items: center; min-inline-size: 0; min-block-size: var(--tk-target); gap: var(--tk-space-2); color: inherit; text-decoration: none; }
.feed-author-avatar { flex: none; inline-size: var(--feed-avatar-size, 2.5rem); block-size: var(--feed-avatar-size, 2.5rem); }
.feed-author > div { min-inline-size: 0; }
.feed-author strong { font-size: var(--tk-text-sm); line-height: 1.3; overflow-wrap: anywhere; }
.feed-author:hover strong, .feed-author:focus-visible strong { color: var(--tk-accent); text-decoration: underline; text-underline-offset: .18em; }
.feed-author:focus-visible { border-radius: var(--tk-radius); outline: 2px solid var(--tk-focus); outline-offset: 2px; }
</style>
