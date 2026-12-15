<script setup lang="ts">
import { TravelerRating } from '@fsd/entities/traveler';
import { browserSession } from '@fsd/shared/api';
import type { WorkspaceMember } from '@fsd/shared/session';
import {
  workspaceConfirmedKey,
  workspaceMemberKey,
} from '@fsd/shared/session';
import {
  UiButton,
  UiDialog,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import { usePoiRating } from '../model/use-poi-rating';

const props = defineProps<{
  poiId: string;
  placeName: string;
  tripId?: string;
  returnPath?: string;
  refreshContext: (signal: AbortSignal) => Promise<boolean>;
}>();
const emit = defineEmits<{ unavailable: [] }>();
const route = useRoute();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const confirmed = useState<boolean | null>(workspaceConfirmedKey, () => null);
const viewer = computed(() => {
  const profile = browserSession?.profile.value;
  return profile === undefined ? (confirmed.value ? member.value?.id ?? null : null) : profile?.id ?? null;
});

const root = useTemplateRef<HTMLElement>('root');
const choicesRoot = useTemplateRef<HTMLElement>('choicesRoot');
const readRetry = useTemplateRef<InstanceType<typeof UiButton>>('readRetry');
const scoreLabelId = useId();
const scoreErrorId = useId();
const options = [1, 2, 3, 4, 5];
const arrows: Partial<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};
const opened = ref(false);
const draft = ref(0);
const touched = ref(false);
const notice = ref(false);
const dialogTitle = ref('');
let focusAfterLogin = false;
let currentContext: string | undefined;
const { response: rating, loading, readingFailed, unavailable, saving, issue, requiresChoice, load, reset, choose, save } = usePoiRating(
  () => ({ poiId: props.poiId, tripId: props.tripId, viewer: viewer.value }),
  () => {
    opened.value = false;
    emit('unavailable');
  },
  signal => props.refreshContext(signal),
);

const login = computed(() => ({
  path: '/login',
  query: { returnTo: `${(props.returnPath ?? route.fullPath).split('#')[0]}#poi-rating` },
}));
const own = computed(() => rating.value?.my_rating);
const summary = computed(() => rating.value?.summary);
const ownLabel = computed(() => {
  if (own.value?.visibility === 'private') {
    return 'Твоя личная оценка';
  }
  return props.tripId ? 'Твоя публичная оценка' : 'Твоя оценка';
});
const canSave = computed(() => !!viewer.value && !!rating.value?.can_rate && !loading.value && !readingFailed.value
  && !requiresChoice.value && draft.value > 0);
const action = computed(() => !props.tripId && own.value?.visibility === 'private'
  ? 'Подтвердить оценку'
  : own.value ? 'Изменить оценку' : 'Оценить место');
const invalid = computed(() => opened.value && touched.value && !draft.value);
const message = computed(() => {
  if (readingFailed.value) {
    return issue.value === 'context' ? 'Не удалось обновить карточку и оценку.' : 'Не удалось загрузить актуальную оценку.';
  }
  switch (issue.value) {
    case 'context': return 'Место изменилось. Проверь карточку и выбери оценку заново.';
    case 'changed': return 'Оценка изменилась. Проверь выбранный балл и сохрани его ещё раз.';
    case 'forbidden': return 'Не удалось сохранить оценку. Проверь, доступно ли действие.';
    case 'retry': return 'Не удалось сохранить оценку. Повтори попытку.';
    default: return '';
  }
});

function focusChoice(value: number) {
  choicesRoot.value?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[value - 1]?.focus({ preventScroll: true });
}

function returnFocus() {
  root.value?.querySelector<HTMLElement>('[data-rating-action]')?.focus({ preventScroll: true });
}

async function start() {
  if (!rating.value?.can_rate) {
    return;
  }
  if (!requiresChoice.value) {
    choose();
    issue.value = undefined;
    draft.value = own.value?.score ?? 0;
  }
  touched.value = false;
  notice.value = false;
  dialogTitle.value = action.value;
  opened.value = true;
  await nextTick();
  focusChoice(draft.value || 1);
}

function select(value: number) {
  if (!loading.value && !saving.value && !readingFailed.value && (draft.value !== value || requiresChoice.value)) {
    draft.value = value;
    choose();
  }
}

function move(event: KeyboardEvent, value: number) {
  const offset = arrows[event.key];
  if (offset === undefined) {
    return;
  }
  event.preventDefault();
  const next = (value - 1 + offset + options.length) % options.length + 1;
  select(next);
  focusChoice(next);
}

function leaveChoices(event: FocusEvent) {
  if (!choicesRoot.value?.contains(event.relatedTarget as Node | null)) {
    touched.value = true;
  }
}

async function submit() {
  if (!canSave.value) {
    return;
  }
  const done = await save(draft.value);
  if (!opened.value) {
    return;
  }
  if (done) {
    notice.value = true;
    opened.value = false;
  }
  else {
    await nextTick();
    if (readingFailed.value) {
      readRetry.value?.$el.focus();
    }
    else {
      focusChoice(draft.value || 1);
    }
  }
}

async function retryRead() {
  await load();
  await nextTick();
  if (opened.value) {
    if (readingFailed.value) {
      readRetry.value?.$el.focus();
    }
    else {
      focusChoice(draft.value || 1);
    }
  }
}

onMounted(() => {
  watch([() => props.poiId, () => props.tripId, viewer], async () => {
    const nextContext = JSON.stringify([props.poiId, props.tripId, viewer.value]);
    currentContext = nextContext;
    reset();
    opened.value = false;
    draft.value = 0;
    notice.value = false;
    await load();
    if (currentContext === nextContext && !focusAfterLogin && !props.tripId && viewer.value
      && route.hash === '#poi-rating' && rating.value?.can_rate) {
      focusAfterLogin = true;
      await start();
    }
  }, { immediate: true, flush: 'sync' });
});

onBeforeUnmount(() => {
  currentContext = undefined;
  reset();
});
</script>

<template>
  <section
    v-if="!unavailable"
    :id="tripId ? undefined : 'poi-rating'"
    ref="root"
    aria-label="Оценка места"
    class="poi-rating"
  >
    <div aria-live="polite" class="poi-rating-info">
      <template v-if="loading && !rating">
        <UiSkeleton class="poi-rating-skeleton" />
        <span class="tk-sr-only">Загружаем оценки</span>
      </template>
      <p v-else-if="readingFailed" class="tk-field-error" role="alert">Не удалось загрузить оценки.</p>
      <p v-else-if="tripId" class="tk-muted">Личная оценка</p>
      <TravelerRating
        v-else-if="summary?.count"
        aria-label="Рейтинг места"
        :rating="summary"
        title="Рейтинг места"
      />
      <p v-else-if="rating" class="tk-muted">Пока нет оценок</p>
      <p v-if="own" class="poi-rating-own">{{ ownLabel }}: {{ own.score }} из 5</p>
    </div>
    <UiButton v-if="readingFailed" :loading="loading" @click="load()">Повторить</UiButton>
    <NuxtLink
      v-else-if="!tripId && !viewer && rating"
      class="tk-button tk-ui-button"
      data-rating-action
      :prefetch="false"
      :to="login"
    >Оценить место</NuxtLink>
    <UiButton
      v-else-if="viewer && rating?.can_rate"
      data-rating-action
      :disabled="loading"
      @click="start"
    >{{ action }}</UiButton>
    <UiStatus v-if="notice" class="poi-rating-notice" tone="success">Оценка сохранена</UiStatus>

    <UiDialog
      v-model="opened"
      layout="compact"
      :persistent="saving"
      :subtitle="placeName"
      :title="dialogTitle"
      @closed="returnFocus"
    >
      <form class="poi-rating-form" @submit.prevent="submit">
        <p v-if="tripId" class="tk-muted">
          {{ own?.visibility === 'public' ? 'После сохранения оценка станет личной и исчезнет из публичной сводки.' : 'Эту оценку будешь видеть только ты.' }}
        </p>
        <p v-else-if="own?.visibility === 'private'" class="tk-muted">После сохранения оценка войдёт в публичную сводку.</p>
        <fieldset class="poi-rating-field" :disabled="saving || loading || readingFailed">
          <legend :id="scoreLabelId" class="tk-label">Твоя оценка</legend>
          <div
            ref="choicesRoot"
            :aria-describedby="invalid ? scoreErrorId : undefined"
            :aria-invalid="invalid || undefined"
            :aria-labelledby="scoreLabelId"
            aria-required="true"
            class="poi-rating-choices"
            role="radiogroup"
            @focusout="leaveChoices"
          >
            <TravelerRating
              aria-hidden="true"
              class="poi-rating-scale"
              hide-votes
              :rating="{ average: draft, count: draft ? 1 : 0 }"
              title=""
            />
            <UiButton
              v-for="value in options"
              :key="value"
              :aria-checked="draft === value && !requiresChoice"
              :aria-label="value + ' из 5'"
              class="poi-rating-choice"
              :expand-hit-area="false"
              icon-only
              role="radio"
              :tabindex="value === (draft || 1) ? 0 : -1"
              variant="ghost"
              @click="select(value)"
              @keydown="move($event, value)"
            />
          </div>
        </fieldset>
        <p
          v-if="invalid"
          :id="scoreErrorId"
          class="tk-field-error"
          role="alert"
        >Выбери оценку.</p>
        <p v-if="message" class="tk-field-error" role="alert">{{ message }}</p>
        <div class="poi-rating-actions">
          <UiButton :disabled="saving" @click="opened = false">Отмена</UiButton>
          <UiButton v-if="readingFailed" ref="readRetry" @click="retryRead">Повторить чтение</UiButton>
          <UiButton
            v-else
            :disabled="!canSave"
            :loading="saving || loading"
            type="submit"
            variant="primary"
          >
            {{ issue === 'retry' ? 'Повторить' : 'Сохранить' }}
          </UiButton>
        </div>
      </form>
    </UiDialog>
  </section>
</template>

<style scoped>
.poi-rating {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: var(--tk-space-2) var(--tk-space-3);
  padding-block: var(--tk-space-3);
  border-block: 1px solid var(--tk-line);
}

.poi-rating > .tk-ui-button { inline-size: fit-content; }
.poi-rating > a { text-decoration: none; }
.poi-rating-info { display: grid; gap: var(--tk-space-1); }
.poi-rating-info p, .poi-rating-form p { margin: 0; }
.poi-rating-own { font-size: var(--tk-text-sm); }
.poi-rating-notice { flex: 0 0 100%; }
.poi-rating-skeleton { inline-size: 10rem; block-size: 1rem; margin-block: calc((var(--tk-target) - 1rem) / 2); }
.poi-rating-form { display: grid; gap: var(--tk-space-4); }
.poi-rating-field { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
.poi-rating-field legend { margin-block-end: var(--tk-space-2); padding: 0; }
.poi-rating-choices, .poi-rating-scale :deep(.traveler-rating-marks) {
  display: grid;
  grid-template-columns: repeat(5, var(--tk-target));
  gap: var(--tk-space-1);
}

.poi-rating-choices { position: relative; inline-size: max-content; }
.poi-rating-choices[aria-invalid="true"] { border-radius: var(--tk-radius); outline: 1px solid var(--tk-danger); outline-offset: 3px; }
.poi-rating-scale { position: absolute; z-index: 1; inset: 0; pointer-events: none; }
.poi-rating-scale :deep(.traveler-rating-marks) { justify-items: center; }
.poi-rating-scale :deep(.traveler-rating-mark) { inline-size: var(--tk-space-5); }
.poi-rating-scale > :deep(:not(.traveler-rating-marks)) { display: none; }
.poi-rating-choice[aria-checked="true"]:not(:disabled) { border-color: var(--tk-accent); }
.poi-rating-actions { display: flex; justify-content: end; flex-wrap: wrap; gap: var(--tk-space-2); }
</style>
