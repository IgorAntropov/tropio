<script setup lang="ts">
import {
  nextTick,
  ref,
  useTemplateRef,
} from 'vue';
import type { PoiAuthorSubscription } from '@fsd/shared/api/poi-author-subscriptions';
import { poiAuthorSubscriptionsPath } from '@fsd/shared/session';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiAvatar,
  UiButton,
  UiScrollPagination,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { usePlaceAuthorSubscriptions } from '../model/use-place-author-subscriptions';

const props = defineProps<{ viewer: string | null; scrollRoot: HTMLElement | null }>();
const route = useRoute();
const list = useTemplateRef<HTMLElement>('list');
const section = useTemplateRef<HTMLElement>('section');
const announcement = ref('');
const { rows, cursor, loading, listIssue, removing, removalIssue, load, remove } = usePlaceAuthorSubscriptions(
  () => props.viewer,
  () => route.fullPath,
);

function profileLink(authorId: string) {
  return { path: '/organizers/' + authorId, query: { returnTo: poiAuthorSubscriptionsPath } };
}

async function unsubscribe(item: PoiAuthorSubscription, event: MouseEvent) {
  const button = event.currentTarget;
  const index = rows.value.indexOf(item);
  announcement.value = '';
  if (!await remove(item.author_id)) {
    if (button instanceof HTMLElement && button.isConnected && document.activeElement === document.body) {
      button.focus();
    }
    return;
  }
  announcement.value = 'Подписка отменена.';
  await nextTick();
  if (document.activeElement === document.body) {
    const actions = list.value?.querySelectorAll<HTMLButtonElement>('li button');
    (actions?.[index] ?? actions?.[index - 1] ?? section.value)?.focus({ preventScroll: true });
  }
}
</script>

<template>
  <section
    ref="section"
    aria-label="Подписки на авторов мест"
    class="place-subscriptions"
    :data-scroll-pending="loading || undefined"
    tabindex="-1"
  >
    <ul v-if="rows.length" ref="list" class="place-subscriptions__list">
      <li
        v-for="item in rows"
        :key="item.author_id"
        class="place-subscriptions__row"
        :data-scroll-anchor="item.author_id"
      >
        <NuxtLink
          v-if="item.author"
          class="place-subscriptions__author"
          :prefetch="false"
          :to="profileLink(item.author_id)"
        >
          <UiAvatar
            aria-hidden="true"
            class="place-subscriptions__avatar"
            :name="item.author.display_name"
            :presence="item.author.presence"
            :src="item.author.avatar?.url"
          />
          <span>{{ item.author.display_name }}</span>
          <span v-if="item.author.presence" class="tk-sr-only">{{ item.author.presence === 'online' ? 'в сети' : 'не в сети' }}</span>
        </NuxtLink>
        <div v-else class="place-subscriptions__author tk-muted">
          <UiAvatar aria-hidden="true" class="place-subscriptions__avatar" name="Автор места" />
          <span>Профиль недоступен</span>
        </div>
        <UiButton
          :aria-label="item.author ? 'Отписаться от автора «' + item.author.display_name + '»' : 'Отписаться от недоступного автора'"
          :disabled="loading || Boolean(removing)"
          :loading="removing === item.author_id"
          variant="ghost"
          @click="unsubscribe(item, $event)"
        >Отписаться</UiButton>
        <p v-if="removalIssue === item.author_id" class="tk-field-error place-subscriptions__error" role="alert">
          Не удалось подтвердить отписку. Повтори попытку.
        </p>
      </li>
    </ul>
    <div v-if="loading && !rows.length" class="place-subscriptions__loading" role="status">
      <span class="tk-sr-only">Загружаем подписки</span>
      <UiSkeleton v-for="line in 3" :key="line" />
    </div>
    <div v-if="listIssue" class="place-subscriptions__retry">
      <p class="tk-field-error" role="alert">Не удалось загрузить подписки.</p>
      <UiButton :disabled="Boolean(removing)" size="sm" @click="load()">Повторить</UiButton>
    </div>
    <UiScrollPagination
      v-else-if="cursor"
      :cursor="cursor"
      :loading="loading"
      :paused="Boolean(removing)"
      :root="scrollRoot"
      @more="load(true)"
    />
    <UiEmptyState
      v-else-if="!loading && !rows.length"
      description="Подписаться на новые места можно в карточке места или профиле автора."
      illustration="records"
      size="compact"
      title="Пока нет подписок"
    />
    <p class="tk-sr-only" role="status">{{ announcement }}</p>
  </section>
</template>

<style scoped>
.place-subscriptions { display: grid; align-content: start; gap: var(--tk-space-4); min-inline-size: 0; max-inline-size: 44rem; }
.place-subscriptions__list { margin: 0; padding: 0; list-style: none; border-block-start: 1px solid var(--tk-line); }
.place-subscriptions__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--tk-space-2);
  padding-block: var(--tk-space-2);
  border-block-end: 1px solid var(--tk-line);
}
.place-subscriptions__author {
  display: flex;
  align-items: center;
  min-inline-size: 0;
  min-block-size: var(--tk-target);
  gap: var(--tk-space-2);
  overflow-wrap: anywhere;
}
a.place-subscriptions__author { color: var(--tk-accent); text-decoration: none; }
a.place-subscriptions__author:hover > span, a.place-subscriptions__author:focus-visible > span { text-decoration: underline; }
.place-subscriptions__avatar { flex: none; inline-size: 2.5rem; block-size: 2.5rem; }
.place-subscriptions__error { grid-column: 1 / -1; margin: 0; }
.place-subscriptions__loading { display: grid; gap: var(--tk-space-2); }
.place-subscriptions__loading > .tk-skeleton { min-block-size: var(--tk-target); }
.place-subscriptions__retry { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-2); }
.place-subscriptions__retry p { margin: 0; }
</style>
