<script setup lang="ts">
import {
  browserSession,
  readFailureStatus,
} from '@fsd/shared/api';
import { editorApi } from '@fsd/shared/api/editor';
import type { Poi } from '@fsd/shared/api/editor';
import { poiDuplicatesApi } from '@fsd/shared/api/poi-duplicates';
import { workspaceConfirmedKey } from '@fsd/shared/session';
import {
  UiButton,
  UiDialog,
  UiSearchField,
  UiSelect,
  UiSkeleton,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';

const props = defineProps<{ poi: Poi; publicCard?: boolean; hideTrigger?: boolean }>();
const route = useRoute();
const authenticated = useState<boolean | null>(workspaceConfirmedKey, () => null);
const open = ref(false);
const checkedPublic = ref(false);
const reportable = computed(() => props.publicCard === true || Boolean(props.poi.primary_poi_id)
  || (props.poi.visibility === 'global' && props.poi.moderation_status === 'approved') || checkedPublic.value);
const term = ref('');
const selected = ref<readonly string[]>([]);
const reason = ref('');
const reasonTouched = ref(false);
const searchResults = ref<NonNullable<Awaited<ReturnType<typeof editorApi.searchPois>>>['items']>([]);
const searched = ref(false);
const searching = ref(false);
const searchFailed = ref(false);
const sending = ref(false);
const receiptId = ref<string>();
const issue = ref('');
const signedOut = ref(false);
let activeSubmit: AbortController | undefined;
let command: { body: string; key: string } | undefined;

const limit = 1000;
const normalizedReason = computed(() => reason.value.trim());
const reasonIssue = computed(() => {
  if (!normalizedReason.value) {
    return 'Укажи основание';
  }
  if ([...normalizedReason.value].length > limit) {
    return 'Умести основание в 1000 символов';
  }
  if (normalizedReason.value.includes(String.fromCharCode(0)) || /[\uD800-\uDFFF]/u.test(normalizedReason.value)) {
    return 'Удали недопустимые символы';
  }
  return '';
});
const chosenId = computed(() => selected.value[0]);
const options = computed(() => searchResults.value.map(({ poi, category_label, distance_m }) => {
  const distance = distance_m === undefined ? '' : ` · ${Math.round(distance_m)} м`;
  return { value: poi.poi_id, label: `${poi.name} · ${category_label}${distance}` };
}));
const loginTarget = computed(() => ({
  path: '/login',
  query: { returnTo: props.publicCard ? `/pois/${props.poi.poi_id}#report-duplicate` : route.fullPath },
}));

onMounted(() => {
  watch(() => props.poi, (poi, _, cleanup) => {
    checkedPublic.value = false;
    if (reportable.value || poi.visibility) {
      return;
    }
    const request = new AbortController();
    cleanup(() => request.abort());
    void editorApi.getPoi(poi.poi_id, request.signal, 'global').then(() => {
      if (!request.signal.aborted) {
        checkedPublic.value = true;
      }
    }).catch(() => undefined);
  }, { immediate: true });

  watch(() => browserSession?.profile.value?.id, (id, previous) => {
    if (previous && previous !== id) {
      activeSubmit?.abort();
      resetReport();
      open.value = false;
    }
  });

  watch(authenticated, (value) => {
    if (value) {
      signedOut.value = false;
      if (props.publicCard && String(route.params.poiId).toLowerCase() === props.poi.poi_id && route.hash === '#report-duplicate') {
        open.value = true;
      }
    }
  }, { immediate: true });
});

const restartSearch = ref(0);
watch([() => term.value.trim(), restartSearch], ([query], _, cleanup) => {
  selected.value = [];
  searchResults.value = [];
  searched.value = false;
  searchFailed.value = false;
  searching.value = [...query].length >= 2;
  if (!searching.value) {
    return;
  }
  const request = new AbortController();
  const timer = setTimeout(async () => {
    try {
      const nearby = props.poi.position;
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]);
      const { items } = await editorApi.searchPois({
        q: query,
        scope: 'global',
        near: `${nearby.lon},${nearby.lat}`,
      }, signal);
      if (!request.signal.aborted) {
        searchResults.value = items.filter(item => item.poi.poi_id !== props.poi.poi_id);
        searched.value = true;
      }
    }
    catch {
      if (!request.signal.aborted) {
        searchFailed.value = true;
      }
    }
    finally {
      if (!request.signal.aborted) {
        searching.value = false;
      }
    }
  }, 250);
  cleanup(() => {
    clearTimeout(timer);
    request.abort();
  });
});

watch([chosenId, normalizedReason], () => {
  issue.value = '';
});
onBeforeUnmount(() => activeSubmit?.abort());

function closeReceipt() {
  if (receiptId.value) {
    resetReport();
  }
}

function show() {
  open.value = true;
}

defineExpose({ show });

function resetReport() {
  receiptId.value = undefined;
  term.value = '';
  selected.value = [];
  reason.value = '';
  reasonTouched.value = false;
  command = undefined;
}

async function submit() {
  const target = chosenId.value;
  if (!authenticated.value || sending.value || !target || reasonIssue.value) {
    return;
  }
  const input = {
    poi_ids: [props.poi.poi_id, target],
    reason: normalizedReason.value,
  };
  const body = JSON.stringify(input);
  if (!command || command.body !== body) {
    command = { body, key: crypto.randomUUID() };
  }
  const request = new AbortController();
  activeSubmit = request;
  sending.value = true;
  issue.value = '';
  try {
    const receipt = await poiDuplicatesApi.createReport(input, command.key, request.signal);
    if (!request.signal.aborted) {
      receiptId.value = receipt.report_id;
    }
  }
  catch (error) {
    if (!request.signal.aborted) {
      const status = readFailureStatus(error);
      if (status === 401) {
        signedOut.value = true;
      }
      else {
        issue.value = status === 404 || status === 422
          ? 'Эта пара мест больше недоступна для жалобы.'
          : 'Не удалось отправить жалобу. Повтори попытку.';
      }
    }
  }
  finally {
    sending.value = false;
    activeSubmit = undefined;
  }
}
</script>

<template>
  <UiButton
    v-if="!hideTrigger && reportable && (!publicCard || authenticated !== null)"
    variant="ghost"
    @click="open = true"
  >Сообщить о дубле</UiButton>
  <UiDialog
    v-model="open"
    class="poi-report-dialog"
    :persistent="sending"
    :subtitle="poi.name"
    title="Жалоба на дубль"
    @closed="closeReceipt"
  >
    <div v-if="receiptId" class="poi-report-outcome">
      <UiStatus tone="success">Жалоба принята</UiStatus>
      <p>Сохрани ссылку, чтобы вернуться к статусу жалобы.</p>
      <NuxtLink class="tk-text-link" :prefetch="false" :to="`/poi-duplicate-reports/${receiptId}`">Открыть статус жалобы</NuxtLink>
    </div>
    <div v-else-if="!authenticated || signedOut" class="poi-report-outcome">
      <p>Чтобы сообщить о дубле, войди в аккаунт.</p>
      <NuxtLink class="tk-text-link" :prefetch="false" :to="loginTarget">Войти</NuxtLink>
    </div>
    <form v-else class="poi-report-form" @submit.prevent="submit">
      <div class="poi-report-fields">
        <UiSearchField
          :disabled="sending"
          label="Поиск второго места"
          :maxlength="240"
          :model-value="term"
          @update:model-value="term = [...$event].slice(0, 120).join('')"
        />
        <div class="poi-report-results">
          <div v-if="searching" class="poi-report-search-loading" role="status">
            <span class="tk-sr-only">Ищем места</span>
            <UiSkeleton class="poi-report-search-skeleton" />
          </div>
          <div v-else-if="searchFailed" class="poi-report-search-error">
            <p class="tk-field-error" role="alert">Не удалось загрузить места.</p>
            <UiButton variant="ghost" @click="restartSearch++">Повторить поиск</UiButton>
          </div>
          <UiSelect
            v-else-if="options.length"
            v-model="selected"
            class="poi-report-candidate"
            :disabled="sending"
            label="Второе место"
            :options="options"
            placeholder="Выбрать место"
          />
          <p v-else class="tk-muted" role="status">{{ searched ? 'Других мест с таким названием не найдено.' : 'Введи не менее двух символов названия.' }}</p>
        </div>
        <UiTextField
          v-model="reason"
          :disabled="sending"
          :error="reasonTouched ? reasonIssue : undefined"
          label="Почему это одно и то же место?"
          required
          :rows="4"
          @blur="reasonTouched = true"
        />
        <p v-if="issue" class="tk-field-error" role="alert">{{ issue }}</p>
      </div>
      <div class="poi-report-actions">
        <UiButton :disabled="sending" variant="secondary" @click="open = false">Отмена</UiButton>
        <UiButton
          :disabled="!chosenId || !!reasonIssue"
          :loading="sending"
          type="submit"
          variant="primary"
        >Отправить жалобу</UiButton>
      </div>
    </form>
  </UiDialog>
</template>

<style scoped>
.poi-report-dialog {
  block-size: min(32rem, var(--tk-dialog-max-height));
}
.poi-report-dialog :deep(.tk-dialog-inner) {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  min-block-size: 0;
  block-size: 100%;
  box-sizing: border-box;
}
.poi-report-dialog :deep(.tk-dialog-header h2),
.poi-report-dialog :deep(.tk-dialog-header p) {
  overflow-wrap: anywhere;
}
.poi-report-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr) auto;
  min-block-size: 0;
  gap: var(--tk-space-4);
}
.poi-report-fields,
.poi-report-outcome {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: var(--tk-space-4);
  min-inline-size: 0;
  min-block-size: 0;
  overflow: auto;
  padding: 2px;
  margin: -2px;
}
.poi-report-fields {
  padding-block-start: var(--tk-space-2);
}
.poi-report-results {
  min-block-size: 4.5rem;
}
.poi-report-candidate {
  grid-template-columns: minmax(0, 1fr);
}
.poi-report-search-skeleton { block-size: 2.75rem; }
@media (max-width: 639px) {
  .poi-report-dialog { block-size: 100dvh; }
}
.poi-report-results p,
.poi-report-outcome p {
  margin: 0;
}
.poi-report-outcome .tk-text-link {
  inline-size: fit-content;
}
.poi-report-search-error,
.poi-report-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--tk-space-2);
}
.poi-report-actions {
  justify-content: flex-end;
}
</style>
