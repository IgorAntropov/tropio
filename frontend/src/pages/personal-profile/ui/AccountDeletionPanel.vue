<script setup lang="ts">
import type { IdentityProfile } from '@fsd/shared/api';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiDialog,
  UiSkeleton,
  UiTextField,
} from '@fsd/shared/ui/kit';
import { useAccountDeletion } from '../model/use-account-deletion';

const props = defineProps<{ profile: IdentityProfile }>();
const router = useRouter();
const {
  backToConfirmation,
  busy,
  close,
  confirm,
  count,
  issue,
  loadMorePlaces,
  morePlaces,
  password,
  passwordError,
  places,
  placesError,
  placesLoading,
  showPlaces,
  start,
  step,
  touchPassword,
  validPassword,
} = useAccountDeletion({
  profile: () => props.profile,
  showReceipt: () => router.push('/account-deletion'),
});

const titleId = useId();
const impactId = useId();
const passwordVisible = ref(false);
const placesTrigger = useTemplateRef<InstanceType<typeof UiButton>>('placesTrigger');
const placesIntro = useTemplateRef<HTMLParagraphElement>('placesIntro');
const open = computed(() => step.value !== 'closed');
const dialogTitle = computed(() => step.value === 'places' ? 'Опубликованные места' : 'Удаление аккаунта');
const pluralRules = new Intl.PluralRules('ru');
const placesImpact = computed(() => {
  switch (pluralRules.select(count.value)) {
    case 'one': return `${count.value} место снимется с публикации`;
    case 'few': return `${count.value} места снимутся с публикации`;
    default: return `${count.value} мест снимутся с публикации`;
  }
});

watch(step, (next, previous) => {
  if (next !== 'confirm') {
    passwordVisible.value = false;
  }
  if (next === 'places') {
    placesIntro.value?.focus();
  }
  if (previous === 'places' && next === 'confirm') {
    placesTrigger.value?.$el.focus();
  }
}, { flush: 'post' });
</script>

<template>
  <section :aria-labelledby="titleId" class="account-deletion">
    <h2 :id="titleId" class="tk-section-title">Управление аккаунтом</h2>
    <p class="tk-muted">После удаления аккаунта твои опубликованные места исчезнут с общей карты.</p>
    <UiButton aria-haspopup="dialog" variant="danger" @click="start()">
      <template #leading><UiIcon name="trash" /></template>
      Удалить аккаунт
    </UiButton>
  </section>

  <UiDialog
    class="account-deletion-dialog"
    :model-value="open"
    :persistent="busy"
    :title="dialogTitle"
    @update:model-value="!$event && close()"
  >
    <form
      v-if="step === 'confirm'"
      class="account-deletion-view"
      novalidate
      @submit.prevent="confirm()"
    >
      <div class="account-deletion-body">
        <p>Удаление аккаунта нельзя отменить.</p>
        <section :aria-labelledby="impactId" class="account-deletion-impact">
          <UiIcon name="mapPin" />
          <div>
            <h3 :id="impactId">Опубликованные места</h3>
            <p v-if="count" class="tk-muted">{{ placesImpact }}</p>
            <p v-else>У тебя нет опубликованных мест.</p>
            <UiButton
              v-if="count"
              ref="placesTrigger"
              class="account-deletion-places-link"
              :disabled="busy"
              variant="ghost"
              @click="showPlaces()"
            >
              <span class="tk-text-link">Посмотреть места</span>
            </UiButton>
          </div>
        </section>
        <p v-if="count" class="tk-muted">Твои места исчезнут с общей карты. Если маршрут другой поездки зависит от такого места, поездка может исчезнуть из каталога, пока её автор не обновит маршрут.</p>
        <UiTextField
          v-model="password"
          autocomplete="current-password"
          :disabled="busy"
          :error="passwordError"
          label="Текущий пароль"
          :maxlength="256"
          name="current-password"
          required
          :type="passwordVisible ? 'text' : 'password'"
          @blur="touchPassword()"
        >
          <template #trailing="{ inputId, disabled }">
            <UiButton
              :aria-controls="inputId"
              :aria-label="passwordVisible ? 'Скрыть пароль' : 'Показать пароль'"
              :disabled="disabled"
              icon-only
              variant="ghost"
              @click="passwordVisible = !passwordVisible"
            >
              <UiIcon :name="passwordVisible ? 'eyeOff' : 'eye'" />
            </UiButton>
          </template>
        </UiTextField>
        <p class="account-deletion-expiry tk-muted"><UiIcon name="clock" /> Подтверждение доступно 15 минут после загрузки списка.</p>
        <div v-if="issue" class="account-deletion-notice" role="alert">
          <UiIcon name="warning" />
          <p>{{ issue }}</p>
        </div>
      </div>
      <footer class="account-deletion-actions">
        <UiButton :disabled="busy" @click="close()">Отмена</UiButton>
        <UiButton
          :disabled="!validPassword || !!passwordError"
          :loading="busy"
          type="submit"
          variant="danger"
        >Удалить аккаунт</UiButton>
      </footer>
    </form>

    <div v-else class="account-deletion-view">
      <div
        v-if="step === 'loading'"
        aria-label="Загружаем данные об удалении"
        class="account-deletion-body"
        role="status"
      >
        <UiSkeleton class="account-deletion-intro-skeleton" />
        <UiSkeleton class="account-deletion-impact-skeleton" />
        <UiSkeleton class="account-deletion-copy-skeleton" />
        <UiSkeleton class="account-deletion-field-skeleton" />
        <UiSkeleton class="account-deletion-intro-skeleton" />
      </div>
      <div v-else-if="step === 'places'" class="account-deletion-body">
        <p ref="placesIntro" class="tk-muted" tabindex="-1">Здесь показаны карточки из публичной витрины. Все публикации можно проверить в «Моих местах».</p>
        <ul v-if="places.length" class="account-deletion-place-list">
          <li v-for="place in places" :key="place.id">
            <UiIcon name="mapPin" />
            <div>
              <strong>{{ place.name }}</strong>
              <p v-if="place.type" class="tk-muted">{{ place.type }}</p>
            </div>
          </li>
        </ul>
        <div
          v-if="placesLoading"
          aria-label="Загружаем места"
          class="account-deletion-body"
          role="status"
        >
          <UiSkeleton class="account-deletion-field-skeleton" />
        </div>
        <template v-else>
          <div v-if="placesError" class="account-deletion-notice" role="alert">
            <UiIcon name="warning" />
            <p>{{ placesError }}</p>
          </div>
          <p v-else-if="!places.length" class="tk-muted">В публичной витрине нет доступных карточек.</p>
          <UiButton v-if="placesError || morePlaces" class="account-deletion-place-more" @click="loadMorePlaces()">
            {{ placesError ? 'Повторить' : 'Показать ещё' }}
          </UiButton>
        </template>
        <NuxtLink class="account-deletion-link tk-text-link" :prefetch="false" to="/pois/manage">Открыть «Мои места»</NuxtLink>
      </div>
      <div v-else-if="step === 'support'" class="account-deletion-body">
        <p>Чтобы удалить этот аккаунт, напиши в поддержку.</p>
        <a class="account-deletion-link tk-text-link" href="mailto:help@tru-la-la.ru">help@tru-la-la.ru</a>
      </div>
      <div v-else-if="step !== 'closed'" class="account-deletion-body">
        <div class="account-deletion-notice" role="alert">
          <UiIcon name="warning" />
          <div>
            <strong v-if="step === 'refresh'">Нужно обновить список</strong>
            <p v-if="issue">{{ issue }}</p>
          </div>
        </div>
      </div>

      <footer v-if="step !== 'closed'" class="account-deletion-actions">
        <UiButton v-if="step === 'places'" @click="backToConfirmation()">
          <template #leading><UiIcon name="arrowLeft" /></template>
          Назад к подтверждению
        </UiButton>
        <UiButton v-else-if="step === 'support' || step === 'in-progress'" @click="close()">Понятно</UiButton>
        <template v-else>
          <UiButton @click="close()">Отмена</UiButton>
          <UiButton v-if="step === 'loading'" disabled variant="danger">Удалить аккаунт</UiButton>
          <UiButton v-else variant="primary" @click="start()">{{ step === 'refresh' ? 'Обновить список' : 'Повторить' }}</UiButton>
        </template>
      </footer>
    </div>
  </UiDialog>
</template>

<style scoped>
.account-deletion {
  display: grid;
  justify-items: start;
  gap: var(--tk-space-3);
  margin-block-start: var(--tk-space-5);
  padding-block-start: var(--tk-space-5);
  border-block-start: 1px solid var(--tk-line);
}
.account-deletion p, .account-deletion-body :is(p, h3) { margin: 0; }
.account-deletion p, .account-deletion-body { line-height: 1.5; }
.account-deletion-dialog :deep(.tk-dialog-inner) {
  box-sizing: border-box;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  gap: var(--tk-space-4);
  block-size: min(35rem, var(--tk-dialog-max-height));
}
.account-deletion-view {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  gap: var(--tk-space-4);
  margin: 0;
  min-block-size: 0;
}
.account-deletion-body {
  display: grid;
  align-content: start;
  gap: var(--tk-space-4);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 3px;
  margin: -3px;
}
.account-deletion-impact, .account-deletion-notice {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--tk-space-3);
  padding: var(--tk-space-4);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-raised);
}
.account-deletion-impact > :deep(svg), .account-deletion-notice > :deep(svg) {
  margin-block-start: 2px;
  color: var(--tk-accent);
  font-size: var(--tk-text-lg);
}
.account-deletion-impact h3 { font-size: var(--tk-text-md); }
.account-deletion-impact p, .account-deletion-notice strong + p { margin-block-start: var(--tk-space-1); }
.account-deletion-places-link {
  margin: 0 0 calc(-1 * var(--tk-space-2)) calc(-1 * var(--tk-space-3));
  color: var(--tk-accent);
}
.account-deletion-notice { border-color: color-mix(in srgb, var(--tk-warning) 32%, var(--tk-line)); background: color-mix(in srgb, var(--tk-warning) 7%, var(--tk-surface)); }
.account-deletion-notice > :deep(svg) { color: var(--tk-warning); }
.account-deletion-expiry { display: flex; align-items: flex-start; gap: var(--tk-space-2); font-size: var(--tk-text-sm); }
.account-deletion-expiry :deep(svg) { flex: none; margin-block-start: 2px; font-size: var(--tk-text-base); }
.account-deletion-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: var(--tk-space-2);
  padding-block-start: var(--tk-space-4);
  border-block-start: 1px solid var(--tk-line);
}
.account-deletion-place-list { display: grid; gap: var(--tk-space-2); padding: 0; margin: 0; list-style: none; }
.account-deletion-place-list li {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: var(--tk-space-3);
  padding: var(--tk-space-3);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  overflow-wrap: anywhere;
}
.account-deletion-place-list :deep(svg) { margin-block-start: var(--tk-space-1); color: var(--tk-accent); }
.account-deletion-place-list p { font-size: var(--tk-text-sm); }
.account-deletion-place-more { justify-self: start; }
.account-deletion-link { display: inline-flex; align-items: center; justify-self: start; min-block-size: var(--tk-target); color: var(--tk-accent); }
.account-deletion-intro-skeleton { inline-size: min(80%, 15rem); min-block-size: 1rem; }
.account-deletion-field-skeleton { min-block-size: 3rem; }
.account-deletion-impact-skeleton { min-block-size: 6rem; }
.account-deletion-copy-skeleton { min-block-size: 3.5rem; }

@media (max-width: 639px) {
  .account-deletion-dialog :deep(.tk-dialog-inner) { block-size: 100%; gap: var(--tk-space-3); }
}

@media (max-width: 560px) {
  .account-deletion-actions > button { flex: 1; }
  .account-deletion-actions > button:last-child { flex-grow: 1.4; }
}
</style>
