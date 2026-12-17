<script setup lang="ts">
import { useAccountDeletionReceipt } from '@fsd/pages/personal-profile';
import {
  UiBrandLogo,
  UiButton,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import '@fsd/shared/ui/kit/kit.css';

definePageMeta({ layout: false });
useHead({
  title: 'Удаление аккаунта — Тру-ла-ла',
  meta: [
    { name: 'robots', content: 'noindex, nofollow' },
    { name: 'referrer', content: 'no-referrer' },
  ],
});

const { count, refresh, state } = useAccountDeletionReceipt();
const title = useTemplateRef<HTMLHeadingElement>('title');
const headings = {
  'loading': 'Удаление аккаунта',
  'processing': 'Удаляем аккаунт',
  'completed': 'Аккаунт удалён',
  'awaiting-confirmation': 'Ждём подтверждения запроса',
  'confirmation-required': 'Нужно заново подтвердить удаление',
  'missing': 'Квитанция недоступна',
  'error': 'Не удалось проверить результат',
};

onMounted(() => {
  title.value?.focus({ preventScroll: true });
  void refresh();
});
</script>

<template>
  <div class="deletion-receipt-page">
    <header class="deletion-receipt-header">
      <UiBrandLogo alt="Тру-ла-ла" :height="46" />
    </header>
    <main class="deletion-receipt-main">
      <section aria-labelledby="receipt-title" class="deletion-receipt">
        <UiStatus v-if="state === 'completed'" tone="success">Завершено</UiStatus>
        <UiStatus v-else-if="state === 'processing'" tone="pending">В обработке</UiStatus>
        <UiSkeleton v-else-if="state === 'loading'" class="deletion-receipt-status-skeleton" />

        <h1
          id="receipt-title"
          ref="title"
          aria-live="polite"
          tabindex="-1"
        >{{ headings[state] }}</h1>

        <template v-if="state === 'loading'">
          <div aria-label="Проверяем состояние удаления" class="deletion-receipt-loading" role="status">
            <UiSkeleton />
            <UiSkeleton />
          </div>
        </template>
        <template v-else-if="state === 'processing'">
          <p>Запрос принят. Мы покажем результат на этой странице. Если обновишь её, проверка продолжится.</p>
        </template>
        <template v-else-if="state === 'completed'">
          <p>Все сеансы завершены.<template v-if="count"> Твои опубликованные места больше не видны на общей карте.</template></p>
          <p class="tk-muted deletion-receipt-detail">Квитанция доступна в этой вкладке в течение 24 часов после завершения.</p>
          <NuxtLink class="tk-button tk-button-primary" :prefetch="false" to="/catalog">Открыть каталог</NuxtLink>
        </template>
        <template v-else-if="state === 'awaiting-confirmation'">
          <p>Пока сервер не подтвердил получение запроса. Проверь статус ещё раз или вернись в профиль, чтобы повторить подтверждение.</p>
          <div class="deletion-receipt-actions">
            <NuxtLink class="tk-button" :prefetch="false" to="/profile">В профиль</NuxtLink>
            <UiButton variant="primary" @click="refresh()">Проверить статус</UiButton>
          </div>
        </template>
        <template v-else-if="state === 'confirmation-required'">
          <p>Открой профиль, чтобы снова проверить список мест и подтвердить удаление.</p>
          <NuxtLink class="tk-button tk-button-primary" :prefetch="false" to="/profile">В профиль</NuxtLink>
        </template>
        <template v-else-if="state === 'missing'">
          <p>Квитанция отсутствует или срок её действия истёк.</p>
          <NuxtLink class="tk-button tk-button-primary" :prefetch="false" to="/catalog">Открыть каталог</NuxtLink>
        </template>
        <template v-else>
          <p>Попробуй ещё раз.</p>
          <UiButton variant="primary" @click="refresh()">Повторить</UiButton>
        </template>
      </section>
    </main>
  </div>
</template>

<style scoped>
:global(body:has(.deletion-receipt-page)) { margin: 0; }
.deletion-receipt-page { min-block-size: 100dvh; color: var(--tk-ink); background: var(--tk-canvas); }
.deletion-receipt-header {
  display: flex;
  align-items: center;
  min-block-size: 63px;
  padding-inline: clamp(.75rem, 3vw, 2rem);
  border-block-end: 1px solid var(--tk-line);
  background: var(--tk-surface);
}
.deletion-receipt-main { display: grid; justify-items: center; padding: clamp(2.5rem, 10vh, 6rem) var(--tk-space-4) var(--tk-space-6); }
.deletion-receipt {
  display: grid;
  justify-items: start;
  align-content: start;
  gap: var(--tk-space-3);
  box-sizing: border-box;
  inline-size: min(100%, 30rem);
  min-block-size: 12rem;
  padding: clamp(1.25rem, 5vw, 2rem);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius-panel);
  background: var(--tk-surface);
}
.deletion-receipt :is(h1, p) { margin: 0; }
.deletion-receipt h1 { font-size: clamp(1.5rem, 3vw, 1.875rem); letter-spacing: -.025em; }
.deletion-receipt h1:focus-visible { outline: 2px solid var(--tk-focus); outline-offset: var(--tk-space-1); }
.deletion-receipt p { line-height: 1.5; }
.deletion-receipt-detail { font-size: var(--tk-text-sm); }
.deletion-receipt-actions { display: flex; flex-wrap: wrap; gap: var(--tk-space-2); }
.deletion-receipt :deep(.tk-button) { margin-block-start: var(--tk-space-2); }
.deletion-receipt-status-skeleton { inline-size: 8rem; block-size: 1.75rem; }
.deletion-receipt-loading { display: grid; gap: var(--tk-space-2); inline-size: 100%; }
.deletion-receipt-loading :deep(.tk-skeleton) { min-block-size: 1rem; }
.deletion-receipt-loading :deep(.tk-skeleton:last-child) { inline-size: 65%; }
</style>
